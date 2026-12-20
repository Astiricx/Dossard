// Objectif « 10 km de Carquefou, sub 39 » : construction du plan, suivi et alertes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, isoDate, thresholdsAt, type ActivityId, type AthleteId, type CompletedActivity, type ISODateTime, type PlanId, type Workout } from '../src/domain/index.ts';
import { withSubjective } from '../src/features/analysis/model/subjective.ts';
import { buildPlan, CHECKPOINT, dayIndex, GOAL, isPlanWorkout, PLAN_START, PLAN_VERSION, planDiff, PREP_START, raceDateProblem, scheduleWeeks, SESSIONS } from '../src/features/goal/model/plan.ts';
import { bestEffortS, predictTenK, progressAlerts, riegel, sessionOf, weekProgress } from '../src/features/goal/model/progress.ts';

const NOW = '2026-11-23T20:00:00.000Z' as ISODateTime;
const ATHLETE = { thresholds: [{ validFrom: isoDate('2026-01-01'), hrMaxBpm: 207, hrRestBpm: 50, bySport: { run: { thresholdSpeedMps: 1000 / 250 }, bike: { ftpW: 240 } } }] };
const build = (raceDate = GOAL.defaultRaceDate) =>
  buildPlan({ raceDate, athleteId: 'local' as AthleteId, athlete: ATHLETE, now: NOW }, 'saison' as PlanId);

test('date de course : un dimanche, entre 6 et 14 semaines après le 4 janvier', () => {
  assert.equal(raceDateProblem('2027-03-07'), null);
  assert.equal(raceDateProblem('2027-02-28'), null);          // date annoncée par certains calendriers
  assert.equal(raceDateProblem('2027-03-06'), 'not_sunday');
  assert.equal(raceDateProblem('2027-02-07'), 'too_early');
  assert.equal(raceDateProblem('2027-04-25'), 'too_late');
  assert.equal(raceDateProblem('2027-02-30'), 'invalid');
});

test('semaines : reprise fixe au 21 décembre, préparation alignée sur la course', () => {
  const weeks = scheduleWeeks(GOAL.defaultRaceDate);
  assert.equal(weeks.length, 11);
  assert.equal(weeks[0]!.start, PLAN_START);
  assert.equal(weeks[2]!.start, PREP_START);
  assert.equal(weeks[10]!.start, '2027-03-01');
  assert.ok(weeks.every((w) => dayIndex(w.start) === 0));
  assert.deepEqual(weeks.slice(0, 2).map((w) => w.phase), ['transition', 'transition']);
  // Une semaine de moins : c'est le début de la préparation qui saute, jamais la fin.
  const earlier = scheduleWeeks(isoDate('2027-02-28'));
  assert.equal(earlier.length, 10);
  assert.equal(earlier[2]!.title, 'Seuil');
  assert.equal(earlier[9]!.title, 'Affûtage et course');
  // Une semaine de plus : la semaine de remise en route est répétée.
  assert.deepEqual(scheduleWeeks(isoDate('2027-03-14')).slice(2, 4).map((w) => w.title), ['Remise en route', 'Remise en route']);
});

test('plan : séances datées, identifiants stables, phases sans chevauchement jusqu’à la course', () => {
  const plan = build();
  const ids = plan.workouts.map((w) => w.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every(isPlanWorkout));
  assert.deepEqual(build().workouts.map((w) => w.id), ids);                       // réinstaller ne crée rien de neuf
  // Retour de voyage : rien avant le mercredi 23 décembre, qui commence par un footing.
  const first = [...plan.workouts].sort((a, b) => a.date.localeCompare(b.date))[0]!;
  assert.deepEqual([first.date, sessionOf(first)?.key], ['2026-12-23', 'footing-30']);
  // Pas de vélo avant le 26 décembre.
  assert.ok(plan.workouts.filter((w) => w.sport === 'bike').every((w) => w.date >= '2026-12-26'));
  // La course, le jour de la course, et l'événement associé.
  const race = plan.workouts.find((w) => w.date === GOAL.defaultRaceDate);
  assert.equal(sessionOf(race!)?.key, 'course');
  assert.deepEqual([plan.race.date, plan.race.priority, plan.race.goal?.timeS], ['2027-03-07', 'A', 2340]);
  // Phases : contiguës, sans chevauchement, de la première semaine au jour de la course.
  assert.deepEqual(plan.phases.map((p) => p.phase), ['transition', 'base', 'build', 'peak', 'taper']);
  plan.phases.forEach((p, i) => { if (i > 0) assert.equal(p.startDate, addDays(plan.phases[i - 1]!.endDate, 1)); });
  assert.equal(plan.phases[0]!.startDate, PLAN_START);
  assert.equal(plan.phases.at(-1)!.endDate, GOAL.defaultRaceDate);
  // Toutes les séances ont une charge calculable quand les seuils sont connus (sauf le renforcement, au RPE).
  assert.ok(plan.workouts.every((w) => w.planned.load !== null), plan.workouts.filter((w) => w.planned.load === null).map((w) => w.id).join());
});

test('plan : le volume de course monte progressivement et plafonne autour de 40 km', () => {
  const plan = build();
  const km = plan.weeks.map((w) => plan.workouts
    .filter((x) => x.sport === 'run' && x.date >= w.start && x.date <= addDays(w.start, 6))
    .reduce((sum, x) => sum + (x.planned.distanceM ?? 0), 0) / 1000);
  assert.ok(km[0]! <= 12, `semaine de reprise : ${km[0]} km`);
  assert.ok(Math.max(...km) <= 40, `pic à ${Math.max(...km)} km`);
  // Après la reprise, aucune hausse de plus de 25 % par rapport aux deux semaines précédentes.
  for (let i = 2; i < km.length; i++) {
    const before = Math.max(km[i - 1]!, km[i - 2]!);
    assert.ok(km[i]! <= before * 1.25 + 0.5, `S${i + 1} : ${km[i]!.toFixed(1)} km après ${before.toFixed(1)} km`);
  }
  // Les séances de qualité n'apparaissent qu'à partir de janvier.
  const firstQuality = plan.workouts.filter((w) => sessionOf(w)?.category === 'run_quality').map((w) => w.date).sort()[0];
  assert.ok(firstQuality !== undefined && firstQuality >= PREP_START);
  assert.ok(Object.keys(SESSIONS).length >= 30);
});

test('meilleur effort : fenêtre glissante sur la série, pauses exclues', () => {
  const timeS = Array.from({ length: 600 }, (_, i) => i * 3);               // 30 min, un point toutes les 3 s
  const steady = timeS.map(() => 4);                                          // 4 m/s : 3 000 m en 750 s
  assert.equal(bestEffortS(timeS, steady, 3000), 750);
  assert.equal(bestEffortS(timeS, steady, 10_000), null);                    // 7,2 km seulement
  // Un passage plus rapide au milieu (5 m/s pendant 10 min) : le meilleur 3 000 m s'y trouve.
  const fast = timeS.map((t) => (t >= 600 && t < 1200 ? 5 : 4));
  assert.equal(bestEffortS(timeS, fast, 3000), 600);
  // Une pause de 2 min (trou dans la série) ne compte pas comme du temps.
  const paused = timeS.map((t) => (t >= 900 ? t + 120 : t));
  assert.equal(bestEffortS(paused, steady, 3000), 750);
  // Valeurs aberrantes ou manquantes ignorées.
  assert.equal(bestEffortS([0, 3, 6], [null, 40, undefined], 5), null);
});

test('estimation 10 km : Riegel sur les 8 dernières semaines', () => {
  assert.equal(Math.round(riegel(650, 3000, 10_000)), 2329);                  // 3 000 m en 10:50 → 38:49
  const today = isoDate('2027-02-01');
  const efforts = [
    { activityId: 'a' as ActivityId, date: isoDate('2027-01-30'), distanceM: 3000, timeS: 650 },
    { activityId: 'b' as ActivityId, date: isoDate('2026-11-22'), distanceM: 5000, timeS: 1100 },   // trop ancien
    { activityId: 'c' as ActivityId, date: isoDate('2027-01-10'), distanceM: 5000, timeS: 1180 },
  ];
  const prediction = predictTenK(efforts, today);
  assert.deepEqual([prediction?.activityId, prediction?.timeS], ['a', 2329]);
  assert.equal(predictTenK([], today), null);
});

const activity = (id: string, date: string, patch: Partial<CompletedActivity> = {}): CompletedActivity => ({
  id: id as ActivityId, athleteId: 'local' as AthleteId, source: { provider: 'fit_file', externalId: null, importedAt: NOW } as CompletedActivity['source'],
  sport: 'run', startTime: `${date}T10:00:00.000Z` as ISODateTime, localDate: isoDate(date), utcOffsetMin: -180, title: id,
  summary: { elapsedS: 2400, movingS: 2400, distanceM: 7000, avgSpeedMps: 2.9, avgHrBpm: 150 }, laps: [], hasStreams: false,
  subjective: {}, load: { value: 40 } as CompletedActivity['load'], isRace: false, ...patch,
} as CompletedActivity);

test('suivi : adhérence par semaine, d’après les séances rapprochées', () => {
  const plan = build();
  const today = isoDate('2027-01-07');                                        // jeudi de la 1re semaine de préparation
  const fartlek = plan.workouts.find((w) => w.id === 'carq-2027-01-05-fartlek-10x1')!;
  const workouts: Workout[] = plan.workouts.map((w) => (w.id === fartlek.id ? { ...w, activityId: 'run1' as ActivityId, matchedBy: 'auto' } : w));
  const weeks = weekProgress(plan.weeks, workouts, [activity('run1', '2027-01-05', { summary: { elapsedS: 2700, movingS: 2700, distanceM: 9000 } })], today);
  const current = weeks.find((w) => w.status === 'current')!;
  assert.equal(current.week.start, PREP_START);
  assert.equal(current.done.sessions, 1);
  assert.equal(current.done.keySessions, 1);
  assert.equal(current.done.runKm, 9);
  // À ce jeudi : fartlek (mardi) et vélo (mercredi) étaient dus, le footing du jour aussi.
  assert.equal(current.adherence, 1 / 3);
  assert.equal(weeks.at(-1)!.status, 'future');
  assert.equal(weeks.at(-1)!.adherence, null);
});

test('alertes : la douleur passe avant tout, puis l’intensité pendant la reprise', () => {
  const base = { today: isoDate('2026-12-30'), workouts: [], weeks: [], prediction: null, prepStart: PREP_START, hrMaxBpm: 207 };
  const stop = progressAlerts({ ...base, activities: [activity('a', '2026-12-29', { subjective: { pain: 6 } })] });
  assert.equal(stop[0]!.level, 'stop');
  assert.match(stop[0]!.body, /médecin/);
  // Deux sorties d'affilée à 3/10 : arrêt aussi.
  const twice = progressAlerts({ ...base, activities: [activity('a', '2026-12-29', { subjective: { pain: 3 } }), activity('b', '2026-12-27', { subjective: { pain: 3 } })] });
  assert.equal(twice[0]!.level, 'stop');
  const once = progressAlerts({ ...base, activities: [activity('a', '2026-12-29', { subjective: { pain: 3 } }), activity('b', '2026-12-27', { subjective: { pain: 1 } })] });
  assert.equal(once[0]!.level, 'warning');
  // Une sortie à 4:20/km pendant la reprise.
  const chill = progressAlerts({ ...base, activities: [activity('a', '2026-12-29', { summary: { elapsedS: 1560, movingS: 1560, distanceM: 6000, avgSpeedMps: 6000 / 1560 } })] });
  assert.match(chill.map((a) => a.title).join(), /Reprise : trop rapide/);
  // Rien d'importé : on le dit.
  assert.match(progressAlerts({ ...base, activities: [] }).map((a) => a.title).join(), /Aucune course/);
});

test('alertes : footing trop soutenu et estimation de l’objectif', () => {
  const plan = build();
  const footing = plan.workouts.find((w) => w.id === 'carq-2027-01-07-footing-35')!;
  const linked = { ...footing, activityId: 'f' as ActivityId, matchedBy: 'auto' as const };
  const alerts = progressAlerts({
    today: isoDate('2027-01-08'), activities: [activity('f', '2027-01-07', { summary: { elapsedS: 2100, movingS: 2100, distanceM: 6500, avgHrBpm: 172 } })],
    workouts: [linked], weeks: [], hrMaxBpm: 207, prepStart: PREP_START,
    prediction: { timeS: 2330, fromDistanceM: 3000, fromTimeS: 650, activityId: 'x' as ActivityId, date: isoDate('2027-01-30') },
  });
  assert.match(alerts.map((a) => a.title).join(' | '), /footing trop soutenu/);
  assert.equal(alerts.at(-1)!.level, 'good');
  assert.match(alerts.at(-1)!.title, /38:50/);
});

test('ressenti : la douleur se note de 0 à 10, une valeur hors échelle est ignorée', () => {
  const th = thresholdsAt(ATHLETE, isoDate('2026-12-01'));
  const a = activity('a', '2026-12-01');
  assert.equal(withSubjective(a, { pain: 0 }, th).subjective.pain, 0);
  assert.equal(withSubjective(a, { pain: 4 }, th).subjective.pain, 4);
  assert.equal('pain' in withSubjective(a, { pain: 11 }, th).subjective, false);
  assert.equal('pain' in withSubjective({ ...a, subjective: { pain: 3 } }, { pain: undefined }, th).subjective, false);
});

test('plan sans allure seuil déclarée : durées, distances et charges prévues restent calculables', () => {
  const plan = buildPlan({ raceDate: GOAL.defaultRaceDate, athleteId: 'local' as AthleteId, athlete: null, now: NOW }, 'saison' as PlanId);
  const runs = plan.workouts.filter((w) => w.sport === 'run');
  assert.ok(runs.every((w) => w.planned.distanceM !== null && w.planned.durationS !== null), runs.filter((w) => w.planned.distanceM === null).map((w) => w.id).join());
});

test('mise à jour : un plan installé avec l’ancien mois chill est détecté et remplacé', () => {
  const plan = build();
  // L'ancienne version contenait des séances du 23 novembre au 3 janvier qui n'existent plus.
  const old = [
    { id: 'carq-2026-11-24-mobilite', date: isoDate('2026-11-24'), activityId: null },
    { id: 'carq-2026-12-01-reprise-alterne', date: isoDate('2026-12-01'), activityId: 'a1' as ActivityId },   // réalisée : conservée
    { id: 'carq-2026-12-27-footing-45', date: isoDate('2026-12-27'), activityId: null },
    ...plan.workouts.filter((w) => w.date >= PREP_START),
  ];
  assert.deepEqual(planDiff(old, plan, isoDate('2026-12-20')), { missing: plan.workouts.filter((w) => w.date < PREP_START).length, obsolete: 2 });
  assert.deepEqual(planDiff(plan.workouts, plan, isoDate('2026-12-20')), { missing: 0, obsolete: 0 });
  assert.match(plan.race.goal?.note ?? '', new RegExp(`plan v${PLAN_VERSION}`));
  // Point de contrôle : trois paliers, du plus ambitieux au plus prudent.
  assert.deepEqual(CHECKPOINT.map((c) => c.goal), ['39:00', '39:30', '40:00']);
});
