// GoalView.tsx — l'onglet Objectif : le plan « 10 km de Carquefou, sub 39 », son installation dans
// le calendrier, le suivi prévu/réalisé, les allures de référence, les séances types et la prévention.
import { useMemo, useState } from 'react';
import { diffDays, parseISODate, thresholdsAt, type BlockDuration, type ISODate, type ISODateTime, type Workout } from '../../domain/index.ts';
import { plannedMetrics } from '../../engine/index.ts';
import { appStore, useApp } from '../../app/store.ts';
import { createAthlete, LOCAL_ATHLETE_ID, localToday, upsertSnapshot } from '../athlete/thresholds.ts';
import { coverSpan, createSeasonPlan, macroCycles, PHASE_COLORS, removeRace, SEASON_PLAN_ID, seasonPlan, upsertRace } from '../calendar/model/season.ts';
import { longDate, shortDate } from '../calendar/model/weeks.ts';
import { buildPmc } from '../stats/model/pmc.ts';
import { describeTarget } from '../workout-builder/labels.ts';
import { formatDuration, formatPace } from '../workout-builder/model/format.ts';
import { card, CheckIcon, fieldLabel, ghostButton, input, inputInvalid, primaryButton, SportBadge } from '../workout-builder/ui.tsx';
import {
  buildPlan, CATEGORY_LABELS, CHECKPOINT, GOAL, INTENSITIES, isPlanWorkout, PLAN_PREFIX, PLAN_START, PLAN_VERSION, planDiff, PLAN_THRESHOLD_SPEED_MPS, planThresholds, PREP_START, RACE_DATE_PROBLEM_TEXT,
  RACE_EVENT_ID, raceDateProblem, scheduleWeeks, SESSIONS, type SessionCategory, type SessionDef,
} from './model/plan.ts';
import { formatClock, predictTenK, progressAlerts, targetPaceText, weekProgress, type AlertLevel, type WeekProgress } from './model/progress.ts';
import { useRecentEfforts } from './useRecentEfforts.ts';

const nowIso = (): ISODateTime => new Date().toISOString() as ISODateTime;
const km = (value: number): string => value.toFixed(1).replace('.', ',');
const section = `${card} p-4`;
const h2 = 'text-base font-semibold text-ink';

export function GoalView({ onOpenCalendar }: { onOpenCalendar: () => void }) {
  const today = useMemo(() => localToday(), []);
  const athlete = useApp((s) => s.athlete);
  const plans = useApp((s) => s.plans);
  const workoutsById = useApp((s) => s.calendar.workouts);
  const activitiesById = useApp((s) => s.calendar.activities);
  const workouts = useMemo(() => Object.values<Workout>(workoutsById), [workoutsById]);
  const activities = useMemo(() => Object.values(activitiesById), [activitiesById]);
  const race = seasonPlan(plans)?.events.find((e) => e.id === RACE_EVENT_ID);
  const installed = race !== undefined;
  const raceDate = race?.date ?? GOAL.defaultRaceDate;
  const weeks = useMemo(() => scheduleWeeks(raceDate), [raceDate]);
  const progress = useMemo(() => weekProgress(weeks, workouts, activities, today), [weeks, workouts, activities, today]);
  const { efforts, loading } = useRecentEfforts(activities, today);
  const prediction = useMemo(() => predictTenK(efforts, today), [efforts, today]);
  const th = thresholdsAt(athlete ?? { thresholds: [] }, today);
  const tsb = useMemo(() => buildPmc(activities, workouts, today).today?.tsb, [activities, workouts, today]);
  const alerts = useMemo(() => progressAlerts({
    today, activities, workouts, weeks: progress, prediction, prepStart: PREP_START,
    ...(th.hrMaxBpm !== undefined ? { hrMaxBpm: th.hrMaxBpm } : {}), ...(tsb !== undefined ? { tsb } : {}),
  }), [today, activities, workouts, progress, prediction, th.hrMaxBpm, tsb]);

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <Hero raceDate={raceDate} today={today} installed={installed} progress={progress} prediction={prediction === null ? null : prediction.timeS} loadingPrediction={loading} />
      <InstallCard installed={installed} versionOk={race?.goal?.note?.includes(`(plan v${PLAN_VERSION})`) ?? false} raceDate={raceDate} today={today} onOpenCalendar={onOpenCalendar} />
      {installed ? (
        <>
          <Alerts alerts={alerts} />
          <ThisWeek progress={progress} workouts={workouts} today={today} />
          <Weeks progress={progress} />
        </>
      ) : null}
      <ThresholdCard hasThreshold={th.bySport.run?.thresholdSpeedMps !== undefined} currentSpeed={th.bySport.run?.thresholdSpeedMps} hrMax={th.hrMaxBpm} ftp={th.bySport.bike?.ftpW} />
      <Paces />
      <Sessions />
      <Prevention />
    </div>
  );
}

// --- En-tête ---------------------------------------------------------------------------------------

function Hero({ raceDate, today, installed, progress, prediction, loadingPrediction }: {
  raceDate: ISODate; today: ISODate; installed: boolean; progress: readonly WeekProgress[]; prediction: number | null; loadingPrediction: boolean;
}) {
  const days = diffDays(today, raceDate);
  const current = progress.find((w) => w.status === 'current');
  const recent = progress.filter((w) => w.status !== 'future' && w.adherence !== null).slice(-4);
  const adherence = recent.length > 0 ? recent.reduce((sum, w) => sum + (w.adherence ?? 0), 0) / recent.length : null;
  const tiles: { label: string; value: string; hint: string }[] = [
    { label: 'Compte à rebours', value: days > 0 ? `J-${days}` : days === 0 ? 'Jour J' : 'Passée', hint: longDate(raceDate) },
    { label: 'Semaine en cours', value: current !== undefined ? `S${current.week.number}` : '—', hint: current !== undefined ? current.week.title : today < PLAN_START ? 'Reprise le mercredi 23 décembre' : 'Hors plan' },
    { label: 'Course cette semaine', value: current !== undefined ? `${km(current.done.runKm)} km` : '—', hint: current !== undefined ? `sur ${km(current.planned.runKm)} km prévus` : '' },
    { label: 'Estimation 10 km', value: prediction !== null ? formatClock(prediction) : '—', hint: loadingPrediction ? 'Calcul en cours…' : prediction !== null ? `objectif ${formatClock(GOAL.targetTimeS)}` : 'Pas de 3 km continu sur 8 semaines' },
  ];
  return (
    <section className={`${card} overflow-hidden`} aria-label="Objectif">
      <div className="racing-stripe h-1" aria-hidden="true" />
      <div className="p-4">
        <p className="text-xs font-medium text-mute">Objectif A</p>
        <h2 className="text-2xl font-black tracking-tight text-ink italic">{GOAL.raceName} en moins de 39 minutes</h2>
        <p className="mt-1 text-sm text-mute tabular-nums">{longDate(raceDate)}, soit {targetPaceText} de moyenne et 19:30 au 5e km.{installed && adherence !== null ? ` Adhérence sur 4 semaines : ${Math.round(adherence * 100)} %.` : ''}</p>
        <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {tiles.map((tile) => (
            <div key={tile.label} className="rounded-lg border border-line bg-raised/40 p-3">
              <dt className="text-xs text-mute">{tile.label}</dt>
              <dd className="mt-0.5 text-2xl font-semibold tracking-tight text-ink tabular-nums">{tile.value}</dd>
              <dd className="text-xs text-mute tabular-nums">{tile.hint}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

// --- Installation du plan ------------------------------------------------------------------------

function InstallCard({ installed, versionOk, raceDate, today, onOpenCalendar }: { installed: boolean; versionOk: boolean; raceDate: ISODate; today: ISODate; onOpenCalendar: () => void }) {
  const [text, setText] = useState<string>(raceDate);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const cycles = useApp((s) => s.cycles);
  const problem = raceDateProblem(text);
  const date = parseISODate(text);
  const end = date ?? raceDate;
  const workoutsById = useApp((s) => s.calendar.workouts);
  const athlete = useApp((s) => s.athlete);
  // Plan installé avec une version antérieure du programme (par exemple l'ancien mois chill) ?
  const diff = useMemo(() => {
    if (!installed) return null;
    const built = buildPlan({ raceDate, athleteId: athlete?.id ?? LOCAL_ATHLETE_ID, athlete, now: nowIso() }, SEASON_PLAN_ID);
    return planDiff(Object.values<Workout>(workoutsById), built, today);
  }, [installed, raceDate, athlete, workoutsById, today]);
  // Version enregistrée dans l'événement de course, ou écart constaté entre le calendrier et le plan à jour.
  const outdated = diff !== null && (!versionOk || diff.missing > 0 || diff.obsolete > 0);
  const foreignPhases = macroCycles(cycles).filter((c) => !c.id.startsWith(PLAN_PREFIX) && c.startDate <= end && c.endDate >= PLAN_START);

  const uninstall = (): number => {
    const state = appStore.getState();
    let kept = 0;
    for (const w of Object.values<Workout>(state.calendar.workouts)) {
      if (!isPlanWorkout(w.id)) continue;
      if (w.activityId === null) state.actions.removeWorkout(w.id); else kept++;
    }
    for (const c of macroCycles(state.cycles)) if (c.id.startsWith(PLAN_PREFIX)) state.actions.removeCycle(c.id);
    const plan = seasonPlan(state.plans);
    if (plan !== undefined) state.actions.savePlan(removeRace(plan, RACE_EVENT_ID, nowIso()));
    return kept;
  };
  const install = (): void => {
    if (date === null || problem !== null) return;
    const kept = installed ? uninstall() : 0;
    const state = appStore.getState();
    const now = nowIso();
    const athleteId = state.athlete?.id ?? LOCAL_ATHLETE_ID;
    const base = seasonPlan(state.plans) ?? createSeasonPlan(athleteId, today, now);
    const built = buildPlan({ raceDate: date, athleteId, athlete: state.athlete, now }, base.id);
    // Deux phases ne peuvent pas couvrir le même jour : celles qui chevauchent le plan sont remplacées.
    for (const c of foreignPhases) state.actions.removeCycle(c.id);
    state.actions.savePlan(upsertRace(coverSpan(base, PLAN_START, date, now), built.race, now));
    state.actions.saveCycles(built.phases);
    const existing = appStore.getState().calendar.workouts;
    const fresh = built.workouts.filter((w) => existing[w.id] === undefined);
    state.actions.saveWorkouts(fresh);
    setConfirming(false);
    const first = built.workouts.map((w) => w.date).sort()[0] ?? PLAN_START;
    setMessage(`${fresh.length} séances ajoutées au calendrier, du ${longDate(first)} au ${longDate(date)}.${kept > 0 ? ` ${kept} séance${kept > 1 ? 's' : ''} déjà réalisée${kept > 1 ? 's' : ''} conservée${kept > 1 ? 's' : ''}.` : ''}`);
  };

  return (
    <section className={section} aria-label="Installation du plan">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <h2 className={h2}>{installed ? 'Plan installé dans le calendrier' : 'Installer le plan dans le calendrier'}</h2>
          <p className="mt-1 text-sm text-mute">
            {installed
              ? 'Les séances sont dans l’onglet Calendrier, rapprochées automatiquement des activités importées le même jour. Tu peux les déplacer ou les modifier comme les autres.'
              : 'Deux semaines de reprise à partir du mercredi 23 décembre, puis la préparation jusqu’à la course : 73 séances, les phases de la saison et la course en objectif A.'}
          </p>
        </div>
        <label className="w-44">
          <span className={fieldLabel}>Date de la course (dimanche)</span>
          <input className={`${input} ${problem !== null ? inputInvalid : ''}`} type="date" value={text} aria-invalid={problem !== null}
            onChange={(event) => { setText(event.currentTarget.value); setConfirming(false); setMessage(null); }} />
        </label>
        {confirming ? (
          <>
            <button type="button" className={primaryButton} onClick={install}>Confirmer</button>
            <button type="button" className={ghostButton} onClick={() => setConfirming(false)}>Annuler</button>
          </>
        ) : (
          <button type="button" className={primaryButton} disabled={problem !== null || (installed && text === raceDate && !outdated)}
            onClick={() => { if (foreignPhases.length > 0 || installed) setConfirming(true); else install(); }}>
            {!installed ? 'Installer le plan' : text !== raceDate ? 'Replanifier à cette date' : 'Mettre à jour le plan'}
          </button>
        )}
      </div>
      {problem !== null ? <p className="mt-2 text-xs text-racing">{RACE_DATE_PROBLEM_TEXT[problem]}</p> : null}
      {outdated && message === null ? (
        <p className="mt-2 rounded-lg border border-amber-400/60 bg-amber-400/10 px-3 py-2 text-xs text-ink" role="status">
          Une nouvelle version du plan est disponible : reprise le 23 décembre après ton voyage, allures de janvier plus prudentes et point de contrôle fin janvier.
          {' '}{diff.obsolete > 0 ? `${diff.obsolete} séance${diff.obsolete > 1 ? 's' : ''} non réalisée${diff.obsolete > 1 ? 's' : ''} de l’ancienne version ser${diff.obsolete > 1 ? 'ont' : 'a'} retirée${diff.obsolete > 1 ? 's' : ''}, et les séances à venir recréées avec leurs nouvelles allures.` : 'Les séances à venir seront recréées avec leurs nouvelles allures.'}
          {' '}Les séances déjà réalisées ne bougent pas.
          {' '}Clique sur « Mettre à jour le plan ».
        </p>
      ) : null}
      {confirming ? (
        <p className="mt-2 text-xs text-ink" role="alert">
          {installed ? 'Les séances du plan pas encore réalisées seront remplacées par la nouvelle version ; celles déjà réalisées restent. ' : ''}
          {foreignPhases.length > 0 ? `${foreignPhases.length} phase${foreignPhases.length > 1 ? 's' : ''} de ta saison chevauche${foreignPhases.length > 1 ? 'nt' : ''} le plan et ser${foreignPhases.length > 1 ? 'ont' : 'a'} remplacée${foreignPhases.length > 1 ? 's' : ''}. ` : ''}
          Tes autres séances ne sont pas touchées.
        </p>
      ) : null}
      {message !== null ? (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-done" role="status">
          {message}
          <button type="button" className="font-medium text-ink underline underline-offset-2" onClick={onOpenCalendar}>Voir le calendrier</button>
        </p>
      ) : null}
      <p className="mt-2 text-xs text-mute">Au 20 décembre 2026, la date était toujours « à confirmer » (l’édition 2026 avait lieu le 1er mars, un calendrier annonce le 28 février 2027). Si elle change, choisis la nouvelle date : seul le début de la préparation s’ajuste.</p>
      {installed ? (
        <button type="button" className="mt-2 text-xs text-mute underline underline-offset-2 hover:text-racing"
          onClick={() => { const kept = uninstall(); setMessage(`Plan retiré.${kept > 0 ? ` ${kept} séance${kept > 1 ? 's' : ''} réalisée${kept > 1 ? 's' : ''} conservée${kept > 1 ? 's' : ''}.` : ''}`); }}>
          Retirer le plan du calendrier
        </button>
      ) : null}
    </section>
  );
}

// --- Alertes ----------------------------------------------------------------------------------------

const ALERT_STYLE: Record<AlertLevel, { border: string; label: string }> = {
  stop: { border: 'border-l-racing', label: 'Arrêt' },
  warning: { border: 'border-l-amber-400', label: 'Attention' },
  info: { border: 'border-l-line-strong', label: 'Info' },
  good: { border: 'border-l-done', label: 'En bonne voie' },
};
function Alerts({ alerts }: { alerts: ReturnType<typeof progressAlerts> }) {
  if (alerts.length === 0) return null;
  return (
    <section className={section} aria-label="Retours sur la préparation">
      <h2 className={h2}>Retours sur ta préparation</h2>
      <ul className="mt-2 space-y-2">
        {alerts.map((alert) => (
          <li key={alert.title} role={alert.level === 'stop' ? 'alert' : undefined} className={`rounded-lg border border-line border-l-4 ${ALERT_STYLE[alert.level].border} bg-raised/40 px-3 py-2`}>
            <p className="text-sm font-semibold text-ink"><span className="mr-2 text-xs font-medium text-mute">{ALERT_STYLE[alert.level].label}</span>{alert.title}</p>
            <p className="mt-0.5 text-xs text-mute">{alert.body}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

// --- Semaine en cours ---------------------------------------------------------------------------

function ThisWeek({ progress, workouts, today }: { progress: readonly WeekProgress[]; workouts: readonly Workout[]; today: ISODate }) {
  const current = progress.find((w) => w.status === 'current') ?? progress.find((w) => w.status === 'future');
  if (current === undefined) return null;
  const list = workouts.filter((w) => isPlanWorkout(w.id) && w.date >= current.week.start && w.date <= current.end).sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);
  return (
    <section className={section} aria-label="Semaine en cours">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className={h2}>S{current.week.number} : {current.week.title}</h2>
        <p className="text-xs text-mute tabular-nums">{shortDate(current.week.start)} – {longDate(current.end)}</p>
      </div>
      <p className="mt-1 text-sm text-mute">{current.week.focus}</p>
      <ul className="mt-3 divide-y divide-line">
        {list.map((w) => {
          const done = w.activityId !== null;
          const missed = !done && w.date < today && (w.sport === 'run' || w.sport === 'bike');
          return (
            <li key={w.id} className="flex items-center gap-3 py-1.5 text-sm">
              <span className="w-20 shrink-0 text-xs text-mute tabular-nums">{shortDate(w.date)}</span>
              <SportBadge sport={w.sport} compact />
              <span className="min-w-0 flex-1 truncate text-ink">{w.title}</span>
              <span className="hidden shrink-0 text-xs text-mute tabular-nums sm:inline">{w.planned.durationS !== null ? formatDuration(w.planned.durationS) : ''}</span>
              <span className={`inline-flex w-20 shrink-0 items-center justify-end gap-1 text-xs font-medium [&>svg]:size-3.5 ${done ? 'text-done' : missed ? 'text-mute line-through' : 'text-mute'}`}>
                {done ? <><CheckIcon />Fait</> : missed ? 'Non fait' : w.date === today ? 'Aujourd’hui' : 'À venir'}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// --- Semaine par semaine -------------------------------------------------------------------------

function Weeks({ progress }: { progress: readonly WeekProgress[] }) {
  const maxKm = Math.max(1, ...progress.map((w) => Math.max(w.planned.runKm, w.done.runKm)));
  return (
    <section className={section} aria-label="Programme semaine par semaine">
      <h2 className={h2}>Programme semaine par semaine</h2>
      <p className="mt-1 text-xs text-mute">Kilomètres de course : barre pleine = réalisés, contour = prévus. Séances : course et vélo rapprochées d’une activité.</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[44rem] text-left text-sm tabular-nums">
          <thead className="text-xs text-mute">
            <tr><th className="py-1 font-medium">Semaine</th><th className="font-medium">Contenu</th><th className="w-56 font-medium">Course (km)</th><th className="text-right font-medium">Séances</th><th className="text-right font-medium">Charge</th></tr>
          </thead>
          <tbody>
            {progress.map((w) => (
              <tr key={w.week.start} className={`border-t border-line align-top ${w.status === 'current' ? 'bg-racing/[0.06]' : ''}`}>
                <td className={`py-2 pr-3 ${w.status === 'current' ? 'shadow-[inset_3px_0_0_var(--color-racing)]' : ''}`}>
                  <span className="block pl-2 font-semibold text-ink">S{w.week.number}</span>
                  <span className="block pl-2 text-[11px] text-mute">{shortDate(w.week.start)}</span>
                </td>
                <td className="py-2 pr-3">
                  <span className="flex items-center gap-1.5 font-medium text-ink">
                    <span className="size-2 shrink-0 rounded-sm" style={{ backgroundColor: PHASE_COLORS[w.week.phase] }} aria-hidden="true" />{w.week.title}
                  </span>
                  <span className="block text-xs text-mute">{w.week.focus}</span>
                </td>
                <td className="py-2 pr-3">
                  <div className="relative mt-1 h-3 rounded-sm border border-line-strong" style={{ width: `${(w.planned.runKm / maxKm) * 100}%`, minWidth: w.planned.runKm > 0 ? 4 : 0 }} aria-hidden="true">
                    <div className="h-full rounded-sm bg-done/70" style={{ width: `${w.planned.runKm > 0 ? Math.min(100, (w.done.runKm / w.planned.runKm) * 100) : 0}%` }} />
                  </div>
                  <span className="mt-0.5 block text-xs text-mute">{w.status === 'future' ? `${km(w.planned.runKm)} prévus` : `${km(w.done.runKm)} / ${km(w.planned.runKm)}`}</span>
                </td>
                <td className="py-2 text-right text-xs text-ink">{w.status === 'future' ? w.planned.sessions : `${w.done.sessions} / ${w.planned.sessions}`}</td>
                <td className="py-2 text-right text-xs text-ink">{w.status === 'future' ? Math.round(w.planned.load) : `${Math.round(w.done.load)} / ${Math.round(w.planned.load)}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// --- Seuils -----------------------------------------------------------------------------------------

function ThresholdCard({ hasThreshold, currentSpeed, hrMax, ftp }: { hasThreshold: boolean; currentSpeed: number | undefined; hrMax: number | undefined; ftp: number | undefined }) {
  const [done, setDone] = useState(false);
  const differs = currentSpeed === undefined || Math.abs(currentSpeed - PLAN_THRESHOLD_SPEED_MPS) > 0.02;
  const apply = (): void => {
    const state = appStore.getState();
    const today = localToday();
    const athlete = state.athlete ?? createAthlete(Intl.DateTimeFormat().resolvedOptions().timeZone);
    const current = athlete.thresholds.find((s) => s.validFrom === today);
    const next = upsertSnapshot(athlete, {
      ...current, validFrom: today, origin: current?.origin ?? 'estimate',
      bySport: { ...current?.bySport, run: { ...current?.bySport?.run, thresholdSpeedMps: PLAN_THRESHOLD_SPEED_MPS } },
    });
    state.actions.saveAthlete(next);
    // Les séances du plan pas encore faites sont recalculées avec ce seuil (durées, distances, charge).
    const refreshed = Object.values<Workout>(state.calendar.workouts)
      .filter((w) => isPlanWorkout(w.id) && w.activityId === null && w.date >= today)
      .map((w) => ({ ...w, planned: plannedMetrics(w, planThresholds(next, w.date)).metrics }));
    if (refreshed.length > 0) state.actions.saveWorkouts(refreshed);
    setDone(true);
  };
  return (
    <section className={section} aria-label="Seuils">
      <h2 className={h2}>Seuils utilisés pour les calculs</h2>
      <p className="mt-1 text-sm text-mute">
        Les distances, durées et charges prévues du plan dépendent de ton allure seuil ; les zones et la charge des activités, de ta FC max et de ta FTP.
      </p>
      <ul className="mt-2 space-y-1 text-sm tabular-nums">
        <li className="text-ink">Allure seuil course : {currentSpeed !== undefined ? `${formatPace(currentSpeed, 'run')}/km` : <span className="text-racing">non renseignée</span>} <span className="text-mute">(plan : 4:10/km)</span></li>
        <li className="text-ink">FC max : {hrMax !== undefined ? `${hrMax} bpm` : <span className="text-racing">non renseignée</span>}</li>
        <li className="text-ink">FTP vélo : {ftp !== undefined ? `${ftp} W` : <span className="text-racing">non renseignée</span>}</li>
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {differs ? <button type="button" className={ghostButton} onClick={apply}>Utiliser l’allure seuil du plan (4:10/km)</button> : null}
        {done ? <span className="text-xs text-done" role="status">Enregistré à la date du jour, séances à venir recalculées.</span> : null}
        {!hasThreshold || hrMax === undefined || ftp === undefined ? <span className="text-xs text-mute">FC max et FTP se règlent dans l’onglet Profil.</span> : null}
      </div>
    </section>
  );
}

// --- Allures -----------------------------------------------------------------------------------------

function Paces() {
  return (
    <section className={section} aria-label="Allures de référence">
      <h2 className={h2}>Allures et intensités de la préparation</h2>
      <p className="mt-1 text-sm text-mute">Calées sur ton niveau de l’automne (10 km en 40 min environ en conditions fraîches). Après un mois de voyage, les séances de janvier partent 5 s/km plus lentes que ces repères ; ils redeviennent la référence en février, selon le test 3 000 m.</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[40rem] text-left text-sm">
          <thead className="text-xs text-mute"><tr><th className="py-1 font-medium">Intensité</th><th className="font-medium">Allure /km</th><th className="font-medium">FC</th><th className="font-medium">Repère</th></tr></thead>
          <tbody>
            {Object.values(INTENSITIES).map((row) => (
              <tr key={row.label} className="border-t border-line align-top">
                <td className="py-2 pr-3 font-medium text-ink">{row.label}</td>
                <td className="py-2 pr-3 whitespace-nowrap text-ink tabular-nums">{row.pace}</td>
                <td className="py-2 pr-3 text-xs whitespace-nowrap text-mute tabular-nums">{row.hr}</td>
                <td className="py-2 text-xs text-mute">{row.cue}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3 className="mt-4 text-sm font-semibold text-ink">Point de contrôle : test 3 000 m de fin janvier</h3>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[32rem] text-left text-sm">
          <thead className="text-xs text-mute"><tr><th className="py-1 font-medium">Temps du test</th><th className="font-medium">Objectif</th><th className="font-medium">Allure 10 km</th><th className="font-medium">Suite</th></tr></thead>
          <tbody>
            {CHECKPOINT.map((row, i) => (
              <tr key={row.goal} className="border-t border-line align-top">
                <td className="py-2 pr-3 whitespace-nowrap text-ink tabular-nums">{row.upTo !== null ? `${i === 0 ? '' : `${CHECKPOINT[i - 1]?.upTo ?? ''} à `}${row.upTo}` : `plus de ${CHECKPOINT[i - 1]?.upTo ?? ''}`}</td>
                <td className="py-2 pr-3 font-semibold text-ink tabular-nums">{row.goal}</td>
                <td className="py-2 pr-3 text-ink tabular-nums">{row.pace}/km</td>
                <td className="py-2 text-xs text-mute">{row.text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// --- Séances types ----------------------------------------------------------------------------------

const ORDER: readonly SessionCategory[] = ['run_quality', 'run_easy', 'bike', 'strength', 'other'];
const durationText = (step: { duration: BlockDuration }): string => {
  const d = step.duration;
  if (d.kind === 'time') return formatDuration(d.seconds);
  if (d.kind === 'distance') return d.meters >= 1000 ? `${String(d.meters / 1000).replace('.', ',')} km` : `${d.meters} m`;
  return 'au tour';
};
function stepsText(session: SessionDef): string[] {
  return session.blocks.map((block) => {
    if ('repeat' in block) {
      const inner = block.steps.map((s) => `${durationText(s)} ${s.role === 'recovery' ? 'récup.' : describeTarget(s.target, session.sport)}`).join(' / ');
      return `${block.repeat} × (${inner})`;
    }
    return `${durationText(block)} : ${block.label ?? describeTarget(block.target, session.sport)}${block.label !== undefined && block.target.kind !== 'rpe' ? ` (${describeTarget(block.target, session.sport)})` : ''}`;
  });
}
function Sessions() {
  const byCategory = useMemo(() => {
    // Une seule entrée par famille de footings, sorties longues et vélos d'endurance, avec la fourchette de durées.
    const families = new Map<string, { session: SessionDef; minutes: number[] }>();
    for (const s of Object.values(SESSIONS)) {
      const match = /^(footing|sortie|velo-ef)-(\d+)(-ld)?$/.exec(s.key);
      const family = match ? `${match[1]}${match[3] ?? ''}` : s.key;
      const entry = families.get(family) ?? { session: s, minutes: [] };
      if (match) entry.minutes.push(Number(match[2]));
      families.set(family, entry);
    }
    const titled = [...families.values()].map(({ session, minutes }) => ({
      session, title: minutes.length > 1 ? session.title.replace(/\d+ min/, `${Math.min(...minutes)} à ${Math.max(...minutes)} min`) : session.title,
    }));
    return ORDER.map((category) => [category, titled.filter((t) => t.session.category === category)] as const);
  }, []);
  return (
    <section className={section} aria-label="Séances types">
      <h2 className={h2}>Séances types</h2>
      <p className="mt-1 text-sm text-mute">Toutes les séances du plan. Une fois le plan installé, elles sont aussi dans la bibliothèque du Calendrier, prêtes à être glissées sur un autre jour.</p>
      <div className="mt-3 grid gap-4 lg:grid-cols-2">
        {byCategory.map(([category, sessions]) => (
          <div key={category}>
            <h3 className="mb-1 text-sm font-semibold text-ink">{CATEGORY_LABELS[category]}</h3>
            <ul className="space-y-1.5">
              {sessions.map(({ session: s, title }) => (
                <li key={s.key}>
                  <details className="rounded-lg border border-line bg-raised/40 px-3 py-2">
                    <summary className="cursor-pointer text-sm font-medium text-ink">{title}</summary>
                    <p className="mt-1 text-xs text-mute">{s.description}</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-ink tabular-nums">{stepsText(s).map((line, i) => <li key={i}>{line}</li>)}</ul>
                  </details>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

// --- Prévention ----------------------------------------------------------------------------------

function Prevention() {
  return (
    <section className={section} aria-label="Prévention de la périostite">
      <h2 className={h2}>Prévention de la périostite et récupération</h2>
      <div className="mt-2 grid gap-4 text-sm text-mute md:grid-cols-2">
        <div>
          <h3 className="font-semibold text-ink">Règle de la douleur</h3>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            <li>0 à 2/10, stable pendant la sortie et disparue le lendemain matin : on continue.</li>
            <li>3 à 4/10, ou qui augmente pendant la sortie : on arrête la séance, la suivante passe sur le vélo.</li>
            <li>5/10 ou plus, ou deux sorties de suite à 3/10 : 5 jours sans course, puis reprise par alternance course/marche.</li>
            <li>Note la douleur de 0 à 10 dans le ressenti de chaque activité : l’onglet Objectif s’en sert pour ses alertes.</li>
          </ul>
          <h3 className="mt-3 font-semibold text-ink">Quand consulter</h3>
          <p className="mt-1">Douleur localisée en un point précis de l’os, douleur au repos ou la nuit, boiterie, ou douleur à l’appui sur une seule jambe : un médecin ou un kinésithérapeute doit écarter une fracture de fatigue avant toute reprise. Ces conseils ne remplacent pas un avis médical.</p>
        </div>
        <div>
          <h3 className="font-semibold text-ink">Au quotidien</h3>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            <li>Mobilité 10 à 20 min trois fois par semaine, renforcement des mollets (soléaire compris) et du tibial antérieur deux fois par semaine.</li>
            <li>Volume de course qui n’augmente pas de plus de 10 à 15 % par semaine : le surplus d’endurance passe par le vélo.</li>
            <li>Footings sur terrain souple quand c’est possible ; séances de qualité sur piste ou sur route plane, jamais en descente.</li>
            <li>Alterner deux paires de chaussures ; garder les chaussures à plaque carbone pour les séances clés et la course.</li>
            <li>Sommeil 7 à 9 h, protéines à chaque repas, apports suffisants en calcium et vitamine D en hiver.</li>
            <li>Après une séance dure : 10 min de marche ou de vélo très facile, et le lendemain toujours facile.</li>
          </ul>
        </div>
      </div>
    </section>
  );
}
