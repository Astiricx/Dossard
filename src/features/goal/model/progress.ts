// progress.ts — suivi de la préparation : adhérence au plan semaine par semaine, estimation du
// temps sur 10 km à partir des séries enregistrées, et alertes. Fonctions pures.
import { addDays, diffDays, type ActivityId, type CompletedActivity, type ISODate, type Stream, type Workout } from '../../../domain/index.ts';
import { longDate } from '../../calendar/model/weeks.ts';
import { GOAL, PLAN_PREFIX, SESSIONS, TARGET_PACE_S_PER_KM, type ScheduledWeek, type SessionDef } from './plan.ts';

/** La séance type d'une séance du plan, retrouvée dans son identifiant « carq-2027-01-05-seuil-3x8 ». */
export function sessionOf(workout: { id: string }): SessionDef | undefined {
  if (!workout.id.startsWith(PLAN_PREFIX)) return undefined;
  return SESSIONS[workout.id.slice(PLAN_PREFIX.length + 'YYYY-MM-DD-'.length)];
}

// --- Adhérence semaine par semaine ---------------------------------------------------------------

export interface WeekProgress {
  week: ScheduledWeek;
  end: ISODate;
  status: 'past' | 'current' | 'future';
  planned: { sessions: number; keySessions: number; runKm: number; bikeMin: number; load: number };
  /** Séances du plan rapprochées d'une activité, et volumes RÉELLEMENT faits (toutes activités de la semaine). */
  done: { sessions: number; keySessions: number; runs: number; runKm: number; bikeMin: number; load: number };
  /** Séances course et vélo faites / prévues à date (renforcement exclu : il est rarement enregistré). null avant la semaine. */
  adherence: number | null;
}

const counted = (w: Workout): boolean => w.sport === 'run' || w.sport === 'bike';

export function weekProgress(weeks: readonly ScheduledWeek[], workouts: Iterable<Workout>, activities: Iterable<CompletedActivity>, today: ISODate): WeekProgress[] {
  const plan = [...workouts].filter((w) => w.id.startsWith(PLAN_PREFIX));
  const done = [...activities];
  return weeks.map((week) => {
    const end = addDays(week.start, 6);
    const inWeek = (date: ISODate): boolean => date >= week.start && date <= end;
    const planned = plan.filter((w) => inWeek(w.date));
    const realized = done.filter((a) => inWeek(a.localDate));
    const status = today > end ? 'past' : today < week.start ? 'future' : 'current';
    const due = planned.filter((w) => counted(w) && w.date <= today);
    const isKey = (w: Workout): boolean => sessionOf(w)?.key_session === true;
    return {
      week, end, status,
      planned: {
        sessions: planned.filter(counted).length,
        keySessions: planned.filter(isKey).length,
        runKm: planned.filter((w) => w.sport === 'run').reduce((sum, w) => sum + (w.planned.distanceM ?? 0), 0) / 1000,
        bikeMin: planned.filter((w) => w.sport === 'bike').reduce((sum, w) => sum + (w.planned.durationS ?? 0), 0) / 60,
        load: planned.reduce((sum, w) => sum + (w.planned.load ?? 0), 0),
      },
      done: {
        sessions: planned.filter((w) => counted(w) && w.activityId !== null).length,
        keySessions: planned.filter((w) => isKey(w) && w.activityId !== null).length,
        runs: realized.filter((a) => a.sport === 'run').length,
        runKm: realized.filter((a) => a.sport === 'run').reduce((sum, a) => sum + (a.summary.distanceM ?? 0), 0) / 1000,
        bikeMin: realized.filter((a) => a.sport === 'bike').reduce((sum, a) => sum + a.summary.movingS, 0) / 60,
        load: realized.reduce((sum, a) => sum + (a.load?.value ?? 0), 0),
      },
      adherence: status === 'future' || due.length === 0 ? null : due.filter((w) => w.activityId !== null).length / due.length,
    };
  });
}

// --- Meilleur effort et estimation sur 10 km --------------------------------------------------------

/**
 * Temps le plus court pour couvrir `distanceM` d'un seul tenant dans une série (vitesse en m/s,
 * un point toutes les ~3 s). Chaque point compte pour son pas, jamais plus de `stepS` : une pause
 * de la montre n'est pas comptée comme du temps de course. null : distance jamais atteinte.
 */
export function bestEffortS(timeS: readonly number[], speedMps: Stream, distanceM: number, stepS = 3): number | null {
  const n = Math.min(timeS.length, speedMps.length);
  // Distance et temps cumulés AVANT chaque point.
  const dist = [0], time = [0];
  for (let i = 0; i < n; i++) {
    const t = timeS[i] as number, next = timeS[i + 1];
    const dt = next !== undefined && next > t ? Math.min(next - t, stepS) : stepS;
    const v = speedMps[i];
    const speed = typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 12 ? v : 0;
    dist.push((dist[i] as number) + speed * dt);
    time.push((time[i] as number) + dt);
  }
  let best: number | null = null;
  let start = 0;
  for (let end = 1; end <= n; end++) {
    // Avancer le début tant que la fenêtre reste au moins aussi longue que la distance visée.
    while (start + 1 < end && (dist[end] as number) - (dist[start + 1] as number) >= distanceM) start++;
    const covered = (dist[end] as number) - (dist[start] as number);
    if (covered < distanceM) continue;
    // Ramené à la distance exacte, à allure constante sur la fenêtre.
    const t = ((time[end] as number) - (time[start] as number)) * (distanceM / covered);
    if (best === null || t < best) best = t;
  }
  return best === null ? null : Math.round(best);
}

/** Formule de Riegel : T2 = T1 × (D2 / D1)^1,06. Classique, mais optimiste pour un coureur peu volumineux. */
export const riegel = (timeS: number, fromM: number, toM: number, exponent = 1.06): number => timeS * (toM / fromM) ** exponent;

export interface Prediction {
  /** Temps estimé sur 10 km, en secondes. */
  timeS: number;
  fromDistanceM: number;
  fromTimeS: number;
  activityId: ActivityId;
  date: ISODate;
}
export const PREDICTION_DISTANCES = [3000, 5000, 10_000] as const;
export const PREDICTION_WINDOW_DAYS = 56;

/**
 * Meilleure estimation sur 10 km d'après les meilleurs 3 000, 5 000 et 10 000 m des 8 dernières
 * semaines. Un fractionné ne compte pas : ses récupérations le ralentissent. L'estimation devient
 * fiable avec le test 3 000 m de fin janvier ou une course.
 */
export function predictTenK(efforts: readonly { activityId: ActivityId; date: ISODate; distanceM: number; timeS: number }[], today: ISODate): Prediction | null {
  let best: Prediction | null = null;
  for (const e of efforts) {
    if (diffDays(e.date, today) > PREDICTION_WINDOW_DAYS || e.date > today) continue;
    const timeS = Math.round(riegel(e.timeS, e.distanceM, GOAL.distanceM));
    if (best === null || timeS < best.timeS) best = { timeS, fromDistanceM: e.distanceM, fromTimeS: e.timeS, activityId: e.activityId, date: e.date };
  }
  return best;
}

// --- Alertes --------------------------------------------------------------------------------------

export type AlertLevel = 'stop' | 'warning' | 'info' | 'good';
export interface ProgressAlert { level: AlertLevel; title: string; body: string }

export interface AlertInput {
  today: ISODate;
  activities: readonly CompletedActivity[];
  workouts: readonly Workout[];
  weeks: readonly WeekProgress[];
  /** FC max de l'athlète à date, si connue. */
  hrMaxBpm?: number;
  /** Forme (TSB) du jour, si l'onglet Statistiques a de quoi la calculer. */
  tsb?: number;
  prediction: Prediction | null;
  prepStart: ISODate;
}

const MEDICAL = 'Douleur précise en un point de l’os, douleur au repos ou la nuit, ou boiterie : consulte un médecin avant de recourir (une fracture de fatigue se soigne autrement qu’une périostite).';
export const formatClock = (seconds: number): string => {
  const s = Math.round(seconds), h = Math.floor(s / 3600), mn = Math.floor((s % 3600) / 60), r = s % 60;
  return h > 0 ? `${h}:${String(mn).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${mn}:${String(r).padStart(2, '0')}`;
};

export function progressAlerts(input: AlertInput): ProgressAlert[] {
  const alerts: ProgressAlert[] = [];
  const runs = input.activities.filter((a) => a.sport === 'run' && a.localDate <= input.today).sort((a, b) => b.startTime.localeCompare(a.startTime));
  const recentRuns = runs.filter((a) => diffDays(a.localDate, input.today) <= 14);

  // 1. Douleur : la règle prime sur tout le reste.
  const pains = recentRuns.map((a) => a.subjective.pain).filter((p): p is number => p !== undefined);
  const lastPain = pains[0];
  if (lastPain !== undefined && (lastPain >= 5 || (lastPain >= 3 && (pains[1] ?? 0) >= 3))) {
    alerts.push({ level: 'stop', title: `Douleur ${lastPain}/10 : arrête la course`, body: `Au moins 5 jours sans course. Le vélo et la natation restent possibles s’ils sont indolores. Reprendre ensuite par le test de reprise (alternance course/marche). ${MEDICAL}` });
  } else if (lastPain !== undefined && lastPain >= 3) {
    alerts.push({ level: 'warning', title: `Douleur ${lastPain}/10 à la dernière sortie`, body: 'Remplace la prochaine séance de qualité par du vélo, et reste sur terrain souple. Si la douleur revient au même niveau à la sortie suivante, coupe 5 jours.' });
  }

  // 2. Reprise : pas d'intensité avant le début de la préparation structurée.
  if (input.today < input.prepStart) {
    const fast = recentRuns.find((a) => a.summary.avgSpeedMps !== undefined && a.summary.avgSpeedMps > 1000 / 300 && (a.summary.distanceM ?? 0) > 3000);
    if (fast !== undefined) alerts.push({ level: 'warning', title: 'Reprise : trop rapide', body: `Sortie du ${longDate(fast.localDate)} à moins de 5:00/km de moyenne. Jusqu’au 4 janvier, uniquement des footings souples : après un mois de voyage, les tibias et le cœur se réhabituent d’abord au volume facile.` });
  }

  // 3. Footings trop rapides : FC moyenne au-dessus de 80 % de la FC max sur une séance facile du plan.
  const ceiling = input.hrMaxBpm !== undefined ? input.hrMaxBpm * 0.8 : 165;
  const byActivity = new Map(input.workouts.filter((w) => w.activityId !== null).map((w) => [w.activityId as ActivityId, w]));
  const hardEasy = recentRuns.filter((a) => sessionOf(byActivity.get(a.id) ?? { id: '' })?.category === 'run_easy' && (a.summary.avgHrBpm ?? 0) > ceiling);
  if (hardEasy.length > 0) {
    alerts.push({ level: 'warning', title: `${hardEasy.length} footing${hardEasy.length > 1 ? 's' : ''} trop soutenu${hardEasy.length > 1 ? 's' : ''}`, body: `FC moyenne au-dessus de ${Math.round(ceiling)} bpm sur une séance prévue facile. Ralentis : les footings servent à récupérer et à construire l’endurance, pas à prouver quelque chose.` });
  }

  // 4. Volume : plus de course que prévu cette semaine.
  const current = input.weeks.find((w) => w.status === 'current');
  if (current !== undefined && current.planned.runKm > 0 && current.done.runKm > current.planned.runKm * 1.15 + 2) {
    alerts.push({ level: 'warning', title: 'Plus de course que prévu cette semaine', body: `${current.done.runKm.toFixed(1).replace('.', ',')} km faits pour ${current.planned.runKm.toFixed(1).replace('.', ',')} km prévus. Un volume qui grimpe trop vite est la première cause de périostite : remplace le surplus par du vélo.` });
  }

  // 5. Séances clés manquées la semaine dernière.
  const last = [...input.weeks].reverse().find((w) => w.status === 'past');
  if (last !== undefined && last.planned.keySessions > last.done.keySessions && input.today >= input.prepStart) {
    const missed = last.planned.keySessions - last.done.keySessions;
    alerts.push({ level: 'info', title: `${missed} séance${missed > 1 ? 's' : ''} clé${missed > 1 ? 's' : ''} manquée${missed > 1 ? 's' : ''} la semaine dernière`, body: 'Ne pas les rattraper en empilant : reprends le plan là où il en est. Une séance manquée ne compromet pas l’objectif, deux semaines de suite si.' });
  }

  // 6. Fatigue.
  if (input.tsb !== undefined && input.tsb < -25) {
    alerts.push({ level: 'warning', title: 'Fatigue élevée', body: `Forme (TSB) à ${Math.round(input.tsb)}. Garde le prochain footing très facile ou remplace-le par du vélo léger, et soigne le sommeil.` });
  }

  // 7. Où en est l'objectif.
  if (input.prediction !== null) {
    const gap = input.prediction.timeS - GOAL.targetTimeS;
    const source = `meilleur ${input.prediction.fromDistanceM / 1000} km en ${formatClock(input.prediction.fromTimeS)} le ${longDate(input.prediction.date)}`;
    alerts.push(gap < 0
      ? { level: 'good', title: `Estimation 10 km : ${formatClock(input.prediction.timeS)}, sous l’objectif`, body: `D’après ton ${source}. L’objectif sub 39 est à ta portée : garde de la marge, la régularité fera le reste.` }
      : { level: 'info', title: `Estimation 10 km : ${formatClock(input.prediction.timeS)}, ${Math.round(gap) === 0 ? 'pile sur l’objectif' : `à ${Math.round(gap)} s de l’objectif`}`, body: `D’après ton ${source}. Une estimation à moins de 60 s de 39:00 à 6 semaines de la course est dans la trajectoire.` });
  }

  if (runs.length === 0) {
    alerts.push({ level: 'info', title: 'Aucune course importée', body: 'Importe tes fichiers .FIT ou synchronise Garmin dans l’onglet Calendrier : le suivi se met à jour tout seul.' });
  }
  const order: Record<AlertLevel, number> = { stop: 0, warning: 1, info: 2, good: 3 };
  return alerts.sort((a, b) => order[a.level] - order[b.level]);
}

/** Allure cible en clair (« 3:54/km »). */
export const targetPaceText = `${Math.floor(TARGET_PACE_S_PER_KM / 60)}:${String(Math.round(TARGET_PACE_S_PER_KM % 60)).padStart(2, '0')}/km`;
