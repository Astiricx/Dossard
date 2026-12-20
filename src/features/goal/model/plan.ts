// plan.ts — le programme « 10 km de Carquefou, sub 39 » : séances types, semaines, et construction
// des séances du calendrier. Fonctions pures, sans état : l'installation est faite par l'onglet Objectif.
//
// Structure :
//  - deux semaines de reprise à partir du mercredi 23 décembre 2026, au retour d'un mois de voyage
//    (5 sorties en 4 semaines) : footings souples seulement, vélo à partir du 26 décembre ;
//  - une préparation structurée du lundi 4 janvier 2027 à la course, construite À REBOURS depuis la
//    date de course : la dernière semaine est toujours l'affûtage, la précédente le dernier gros bloc.
//    Changer la date de course allonge ou raccourcit le début de la préparation, jamais la fin.
//
// Les allures viennent de l'analyse de l'historique de l'athlète (10 km en 40:03 en mars 2026,
// 5 km en 18:59 en mai 2026, fractionnés à 3:52–3:56/km en octobre-novembre). Après un mois de
// voyage, les séances de janvier partent 5 s/km plus lentes ; le test 3 000 m de fin janvier fixe
// l'objectif final (voir CHECKPOINT).
import {
  addDays, diffDays, newId, parseISODate, thresholdsAt,
  type Athlete, type AthleteId, type BlockDuration, type BlockId, type EventId, type IntensityTarget, type ISODate, type ISODateTime,
  type MacroCycle, type PlanId, type RaceEvent, type ResolvedThresholds, type RepeatBlock, type Sport, type StepBlock, type StepRole, type Workout, type WorkoutBlock, type WorkoutId,
} from '../../../domain/index.ts';
import { plannedMetrics } from '../../../engine/index.ts';

// --- Objectif -----------------------------------------------------------------------------------

export const GOAL = {
  raceName: '10 km de Carquefou',
  /** Date annoncée par l'athlète. Toujours « à confirmer » publiquement au 20 décembre 2026 : réglable. */
  defaultRaceDate: '2027-03-07' as ISODate,
  distanceM: 10_000,
  targetTimeS: 39 * 60,
} as const;
/** Allure cible en secondes par km : 39:00 / 10 = 3:54/km. */
export const TARGET_PACE_S_PER_KM = GOAL.targetTimeS / (GOAL.distanceM / 1000);

/** Lundi de la semaine de reprise. La première séance est le mercredi 23 décembre 2026, au retour de voyage. */
export const PLAN_START = '2026-12-21' as ISODate;
/** Version du contenu du plan : sert à proposer la mise à jour d'un plan installé avec une version antérieure. */
export const PLAN_VERSION = 2;

/**
 * Point de contrôle : le test 3 000 m de fin janvier décide de l'objectif final. Après un mois de
 * voyage, viser 39:00 sans le vérifier serait un pari : ces seuils le transforment en décision.
 */
export const CHECKPOINT = [
  { upTo: '10:50', goal: '39:00', pace: '3:54', text: 'Objectif sub 39 maintenu, allures du plan inchangées.' },
  { upTo: '11:10', goal: '39:30', pace: '3:57', text: 'Viser 39:30 : séances à allure 10 km en 3:56–3:59, seuil inchangé.' },
  { upTo: null, goal: '40:00', pace: '4:00', text: 'Viser 40:00 : toutes les allures de février ralenties de 5 s/km. Sub 39 se jouera sur une course de printemps.' },
] as const;
/** Début de la préparation structurée. */
export const PREP_START = '2027-01-04' as ISODate;
/** Préfixe des identifiants : il repère tout ce que le plan a créé, pour le retirer proprement. */
export const PLAN_PREFIX = 'carq-';
export const RACE_EVENT_ID = 'carq-race' as EventId;
export const isPlanWorkout = (id: string): boolean => id.startsWith(PLAN_PREFIX);

// --- Allures et intensités ----------------------------------------------------------------------

/** « 3:54 » → 234 secondes. */
export const paceSeconds = (text: string): number => {
  const [m = '0', s = '0'] = text.split(':');
  return Number(m) * 60 + Number(s);
};
/** Fourchette d'allure, de la plus lente à la plus rapide, en vitesse (m/s). */
const pace = (slow: string, fast: string): IntensityTarget =>
  ({ kind: 'absolute', unit: 'mps', low: 1000 / paceSeconds(slow), high: 1000 / paceSeconds(fast) });
const hrMax = (low: number, high: number): IntensityTarget => ({ kind: 'relative', basis: 'hr_max', low, high });
const ftp = (low: number, high: number): IntensityTarget => ({ kind: 'relative', basis: 'ftp', low, high });
const rpe = (value: number): IntensityTarget => ({ kind: 'rpe', value });

/** Les repères d'intensité de la préparation. Le texte est affiché tel quel dans l'onglet Objectif. */
export const INTENSITIES = {
  easy: { label: 'Footing / endurance fondamentale', pace: '5:35–6:05', hr: 'FC < 160 (≤ 77 % FC max)', cue: 'Tu peux parler en phrases complètes. La FC prime sur l’allure : par forte chaleur, ralentir autant qu’il le faut pour rester sous 160.', target: pace('6:05', '5:35') },
  steady: { label: 'Endurance active (fin de sortie longue)', pace: '4:30–4:45', hr: '160–172', cue: 'Confortablement soutenu, respiration audible mais régulière.', target: pace('4:45', '4:30') },
  threshold: { label: 'Seuil', pace: '4:05–4:12', hr: '178–188', cue: 'Allure tenable environ 1 h en course. Dur mais contrôlé : tu pourrais faire une répétition de plus.', target: pace('4:12', '4:05') },
  race: { label: 'Allure 10 km cible (sub 39)', pace: '3:52–3:56', hr: '185–195 (monte en fin de répétition)', cue: '3:54/km = 39:00. Régularité avant tout : aucune répétition plus rapide que 3:50.', target: pace('3:56', '3:52') },
  vma: { label: 'VMA courte (400–500 m)', pace: '3:30–3:38', hr: 'non pertinente (trop courte)', cue: 'Vite et relâché, foulée dynamique. On s’arrête si la technique se dégrade.', target: pace('3:38', '3:30') },
  strides: { label: 'Lignes droites', pace: '3:15–3:40', hr: '—', cue: '20 s progressives jusqu’à ~90 % de ta vitesse max, retour en trottinant. Jamais en force.', target: pace('3:40', '3:15') },
} as const;
const TROT = pace('6:30', '5:45');

// --- Séances types --------------------------------------------------------------------------------

export type SessionCategory = 'run_quality' | 'run_easy' | 'bike' | 'strength' | 'other';
export const CATEGORY_LABELS: Record<SessionCategory, string> = {
  run_quality: 'Course : séances clés', run_easy: 'Course : footings et sorties longues', bike: 'Vélo (route ou home trainer)',
  strength: 'Renforcement et mobilité', other: 'Activités portées',
};

type StepSpec = { role: StepRole; duration: BlockDuration; target: IntensityTarget; label?: string; profile?: 'steady' | 'ramp' };
type BlockSpec = StepSpec | { repeat: number; steps: StepSpec[] };
export interface SessionDef {
  key: string;
  category: SessionCategory;
  sport: Sport;
  title: string;
  /** Repères d'exécution, affichés dans la séance et dans l'onglet Objectif. */
  description: string;
  blocks: readonly BlockSpec[];
  /** Séance clé : sert au suivi de l'adhérence aux séances de qualité. */
  key_session?: boolean;
}

const min = (m: number): BlockDuration => ({ kind: 'time', seconds: Math.round(m * 60) });
const sec = (s: number): BlockDuration => ({ kind: 'time', seconds: s });
const m = (meters: number): BlockDuration => ({ kind: 'distance', meters });
const wu = (minutes: number, label = 'Échauffement en footing, puis 5 min de gammes (talons-fesses, montées de genoux, foulées bondissantes légères)'): StepSpec =>
  ({ role: 'warmup', duration: min(minutes), target: INTENSITIES.easy.target, label });
const cd = (minutes: number): StepSpec => ({ role: 'cooldown', duration: min(minutes), target: INTENSITIES.easy.target, label: 'Retour au calme en footing très lent' });
const trot = (duration: BlockDuration): StepSpec => ({ role: 'recovery', duration, target: TROT, label: 'Récupération en trottinant' });
const strides = (count: number): BlockSpec => ({ repeat: count, steps: [
  { role: 'active', duration: sec(20), target: INTENSITIES.strides.target, label: 'Ligne droite progressive' },
  { role: 'recovery', duration: sec(40), target: TROT, label: 'Retour en trottinant' },
] });
const exercise = (minutes: number, label: string, effort = 4): StepSpec => ({ role: 'active', duration: min(minutes), target: rpe(effort), label });

const PAIN_RULE = 'Règle de la douleur : une gêne aux tibias ≤ 2/10 qui ne monte pas pendant la sortie et a disparu le lendemain matin est acceptable. Au-delà, ou si elle augmente : on arrête, on marche, on note la douleur dans le ressenti.';

const footing = (minutes: number): SessionDef => ({
  key: `footing-${minutes}`, category: 'run_easy', sport: 'run', title: `Footing ${minutes} min`,
  description: `Footing souple, FC < 160. Terrain souple de préférence (parc, chemin, piste). ${PAIN_RULE}`,
  blocks: [{ role: 'active', duration: min(minutes), target: INTENSITIES.easy.target, label: 'Footing souple, FC < 160' }],
});
const footingStrides = (minutes: number): SessionDef => ({
  key: `footing-${minutes}-ld`, category: 'run_easy', sport: 'run', title: `Footing ${minutes} min + 4 lignes droites`,
  description: `Footing souple, puis 4 lignes droites de 20 s sur terrain plat et souple, récupération 40 s. Seulement si aucune douleur aux tibias. ${PAIN_RULE}`,
  blocks: [{ role: 'active', duration: min(minutes - 5), target: INTENSITIES.easy.target, label: 'Footing souple, FC < 160' }, strides(4), { role: 'cooldown', duration: min(1), target: INTENSITIES.easy.target }],
});
const longRun = (minutes: number): SessionDef => {
  const steady = minutes >= 70 ? 10 : 0;
  return {
    key: `sortie-${minutes}`, category: 'run_easy', sport: 'run', title: `Sortie longue ${minutes} min`,
    description: steady > 0
      ? `Sortie longue en endurance fondamentale, les 10 dernières minutes en endurance active (4:30–4:45). Boire toutes les 20 min s’il fait chaud. ${PAIN_RULE}`
      : `Sortie longue en endurance fondamentale, FC < 160 du début à la fin. C’est la durée qui compte, pas l’allure. ${PAIN_RULE}`,
    blocks: steady > 0
      ? [{ role: 'active', duration: min(minutes - steady), target: INTENSITIES.easy.target, label: 'Endurance fondamentale, FC < 160' }, { role: 'active', duration: min(steady), target: INTENSITIES.steady.target, label: 'Endurance active' }]
      : [{ role: 'active', duration: min(minutes), target: INTENSITIES.easy.target, label: 'Endurance fondamentale, FC < 160' }],
  };
};
const bikeEasy = (minutes: number): SessionDef => ({
  key: `velo-ef-${minutes}`, category: 'bike', sport: 'bike', title: `Vélo endurance ${minutes} min`,
  description: 'Endurance fondamentale à vélo : 60–72 % de la FTP (≈ 145–175 W pour une FTP de 240 W), cadence 85–95 tr/min. Remplace du volume de course sans impact sur les tibias. Sur home trainer, ventilateur obligatoire.',
  blocks: [{ role: 'active', duration: min(minutes), target: ftp(0.6, 0.72), label: 'Endurance, cadence 85–95' }],
});

const SESSION_LIST: readonly SessionDef[] = [
  // Mobilité et renforcement : 2 à 3 fois par semaine, toute la préparation.
  { key: 'mobilite', category: 'strength', sport: 'strength', title: 'Mobilité et prévention tibias (20 min)',
    description: 'À faire au calme, sans douleur. Peut se faire en plus d’une séance de course, le soir.',
    blocks: [
      exercise(4, 'Cheville : genou au mur (dorsiflexion), 2 × 10 par jambe', 2),
      exercise(4, 'Tibial antérieur : relever la pointe du pied contre un élastique, 3 × 15', 3),
      exercise(3, 'Mollets : étirement doux genou tendu puis genou fléchi, 2 × 30 s', 2),
      exercise(3, 'Pied : « short foot » et ramassage d’une serviette avec les orteils', 2),
      exercise(6, 'Hanches : 90/90, fente du psoas, rotations, 2 × 45 s', 2),
    ] },
  { key: 'renfo-doux', category: 'strength', sport: 'strength', title: 'Renforcement doux (25 min)',
    description: 'Phase de réparation : exercices sans impact. La douleur ne doit pas dépasser 2/10 pendant et après.',
    blocks: [
      exercise(5, 'Mollets en isométrique : pointes de pieds contre un mur, 5 × 30 s', 4),
      exercise(5, 'Montées sur pointes deux pieds, descente lente en 3 s, 3 × 15', 4),
      exercise(4, 'Tibial antérieur : élastique, 3 × 15', 3),
      exercise(6, 'Squat 3 × 12 et pont fessier 3 × 12', 4),
      exercise(5, 'Gainage face et côtés, 3 × 30 s', 4),
    ] },
  { key: 'renfo', category: 'strength', sport: 'strength', title: 'Renforcement coureur (30 min)',
    description: 'À partir de janvier. Les sauts « pogo » seulement si aucune douleur aux tibias depuis 2 semaines.',
    blocks: [
      exercise(6, 'Mollet sur une jambe, descente lente : 3 × 12 genou tendu + 3 × 12 genou fléchi (soléaire)', 5),
      exercise(6, 'Squat bulgare 3 × 8 par jambe et pont fessier sur une jambe 3 × 10', 5),
      exercise(4, 'Tibial antérieur : élastique, 3 × 15', 3),
      exercise(5, 'Gainage latéral avec abduction de hanche, 3 × 30 s par côté', 5),
      exercise(4, 'Sauts « pogo » sur place, 2 × 20 (option, si aucune douleur)', 5),
      exercise(5, 'Mobilité hanches et chevilles', 2),
    ] },
  { key: 'portee-30', category: 'other', sport: 'other', title: 'Activité portée 30 min',
    description: 'Natation, elliptique, vélo d’appartement ou marche rapide : entretenir le cardio sans impact. FC 125–155.',
    blocks: [{ role: 'active', duration: min(30), target: hrMax(0.6, 0.75), label: 'Effort facile, sans impact' }] },
  { key: 'reprise-alterne', category: 'run_easy', sport: 'run', title: 'Test de reprise : 8 × (2 min course / 1 min marche)',
    description: `Seulement si : 7 jours sans douleur au quotidien, appui sur une jambe et 10 sauts sur place indolores. Terrain souple, footing très lent. Si la douleur dépasse 2/10 : arrêt et 5 jours de plus sans course. ${PAIN_RULE}`,
    blocks: [
      { role: 'warmup', duration: min(5), target: rpe(2), label: 'Marche rapide' },
      { repeat: 8, steps: [
        { role: 'active', duration: min(2), target: INTENSITIES.easy.target, label: 'Course très lente' },
        { role: 'recovery', duration: min(1), target: rpe(2), label: 'Marche' },
      ] },
      { role: 'cooldown', duration: min(3), target: rpe(2), label: 'Marche' },
    ] },
  footing(20), footing(25), footing(30), footing(35), footing(40), footing(45),
  footingStrides(30), footingStrides(35), footingStrides(40),
  longRun(50), longRun(55), longRun(60), longRun(65), longRun(70), longRun(75), longRun(80),
  bikeEasy(45), bikeEasy(60), bikeEasy(75),
  { key: 'velo-sst-2x15', category: 'bike', sport: 'bike', title: 'Vélo : 2 × 15 min tempo (sweet spot)',
    description: 'Travail du seuil sans impact. 88–93 % de la FTP (≈ 210–225 W), cadence 85–95, récupération 5 min facile.',
    blocks: [
      { role: 'warmup', duration: min(15), target: ftp(0.55, 0.7), label: 'Échauffement progressif', profile: 'ramp' },
      { repeat: 2, steps: [
        { role: 'active', duration: min(15), target: ftp(0.88, 0.93), label: 'Tempo' },
        { role: 'recovery', duration: min(5), target: ftp(0.5, 0.6), label: 'Facile' },
      ] },
      { role: 'cooldown', duration: min(10), target: ftp(0.5, 0.6), label: 'Retour au calme' },
    ] },
  { key: 'velo-pma-5x3', category: 'bike', sport: 'bike', title: 'Vélo : 5 × 3 min à PMA',
    description: 'VO2max sans impact : 106–115 % de la FTP (≈ 255–275 W), récupération 3 min facile. Semaine d’assimilation : remplace une séance de VMA à pied.',
    blocks: [
      { role: 'warmup', duration: min(15), target: ftp(0.55, 0.7), label: 'Échauffement progressif', profile: 'ramp' },
      { repeat: 5, steps: [
        { role: 'active', duration: min(3), target: ftp(1.06, 1.15), label: 'PMA' },
        { role: 'recovery', duration: min(3), target: ftp(0.5, 0.6), label: 'Facile' },
      ] },
      { role: 'cooldown', duration: min(10), target: ftp(0.5, 0.6), label: 'Retour au calme' },
    ] },
  // Course : séances clés.
  { key: 'fartlek-10x1', category: 'run_quality', sport: 'run', title: 'Fartlek 10 × (1 min vite / 1 min lent)', key_session: true,
    description: 'Première séance de rythme depuis novembre : la « vite » entre 4:00 et 4:10, sans regarder la montre en permanence. Doit rester facile à finir.',
    blocks: [wu(15, 'Échauffement en footing'), { repeat: 10, steps: [
      { role: 'active', duration: min(1), target: pace('4:10', '4:00'), label: 'Vite, relâché' }, trot(min(1)),
    ] }, cd(10)] },
  { key: 'seuil-3x8', category: 'run_quality', sport: 'run', title: 'Seuil 3 × 8 min', key_session: true,
    description: 'Premier seuil après la coupure : 4:12–4:18, récupération 2 min en trottinant. Si la FC dépasse 186 dès la 1re répétition, ralentir de 5 s/km.',
    blocks: [wu(15), { repeat: 3, steps: [{ role: 'active', duration: min(8), target: pace('4:18', '4:12'), label: 'Seuil' }, trot(min(2))] }, cd(10)] },
  { key: 'seuil-2x12', category: 'run_quality', sport: 'run', title: 'Seuil 2 × 12 min', key_session: true,
    description: 'Allure seuil 4:10–4:15 (encore 5 s/km de marge après la coupure), récupération 3 min. La 2e répétition doit être aussi rapide que la 1re.',
    blocks: [wu(15), { repeat: 2, steps: [{ role: 'active', duration: min(12), target: pace('4:15', '4:10'), label: 'Seuil' }, trot(min(3))] }, cd(10)] },
  { key: 'seuil-3x10', category: 'run_quality', sport: 'run', title: 'Seuil 3 × 10 min', key_session: true,
    description: 'Allure seuil 4:05–4:10, récupération 2 min. Séance de « soutien » de la vitesse spécifique.',
    blocks: [wu(15), { repeat: 3, steps: [{ role: 'active', duration: min(10), target: pace('4:10', '4:05'), label: 'Seuil' }, trot(min(2))] }, cd(10)] },
  { key: 'seuil-20', category: 'run_quality', sport: 'run', title: 'Seuil 20 min continu + 4 × 200 m', key_session: true,
    description: '20 min d’un bloc à 4:05–4:10, puis 4 × 200 m vifs (3:20–3:30/km) récupération 200 m en trottinant pour finir sur une foulée rapide.',
    blocks: [wu(15), { role: 'active', duration: min(20), target: pace('4:10', '4:05'), label: 'Seuil continu' }, trot(min(3)),
      { repeat: 4, steps: [{ role: 'active', duration: m(200), target: pace('3:30', '3:20'), label: '200 m vif' }, trot(m(200))] }, cd(10)] },
  { key: 'vma-12x400', category: 'run_quality', sport: 'run', title: 'VMA 12 × 400 m', key_session: true,
    description: '400 m en 1:26–1:28 (3:35–3:40/km), récupération 1:15 en trottinant. Sur piste ou portion plate et souple. Arrêter à 10 si la foulée se dégrade.',
    blocks: [wu(15), strides(3), { repeat: 12, steps: [{ role: 'active', duration: m(400), target: pace('3:40', '3:35'), label: '400 m' }, trot(sec(75))] }, cd(10)] },
  { key: 'vma-8x500', category: 'run_quality', sport: 'run', title: 'VMA 8 × 500 m', key_session: true,
    description: '500 m en 1:47–1:50 (3:34–3:40/km), récupération 1:30. Rappel de vitesse au milieu du bloc spécifique.',
    blocks: [wu(15), strides(2), { repeat: 8, steps: [{ role: 'active', duration: m(500), target: pace('3:40', '3:34'), label: '500 m' }, trot(sec(90))] }, cd(10)] },
  { key: 'test-3000', category: 'run_quality', sport: 'run', title: 'Test 3 000 m', key_session: true,
    description: 'Test chronométré, idéalement sur piste. Départ prudent (premier km vers 3:40), puis accélérer. C’est le point de contrôle de la préparation : 10:50 ou moins, objectif 39:00 maintenu ; 10:51 à 11:10, viser 39:30 ; au-delà, viser 40:00 (détail dans l’onglet Objectif).',
    blocks: [wu(20, 'Échauffement en footing, puis 5 min de gammes'), strides(3), { role: 'active', duration: m(3000), target: pace('3:45', '3:30'), label: '3 000 m chronométrés' }, cd(12)] },
  { key: 'spe-5x1000', category: 'run_quality', sport: 'run', title: 'Allure 10 km : 5 × 1 000 m', key_session: true,
    description: '1 000 m en 3:55–3:58, récupération 1:30 en trottinant. On s’approche de l’allure cible sans la forcer.',
    blocks: [wu(15), strides(2), { repeat: 5, steps: [{ role: 'active', duration: m(1000), target: pace('3:58', '3:55'), label: '1 000 m' }, trot(sec(90))] }, cd(10)] },
  { key: 'spe-6x1000', category: 'run_quality', sport: 'run', title: 'Allure 10 km : 6 × 1 000 m', key_session: true,
    description: '1 000 m en 3:52–3:56, récupération 1:15. Même allure du premier au dernier.',
    blocks: [wu(15), strides(2), { repeat: 6, steps: [{ role: 'active', duration: m(1000), target: INTENSITIES.race.target, label: '1 000 m' }, trot(sec(75))] }, cd(10)] },
  { key: 'spe-3x2000', category: 'run_quality', sport: 'run', title: 'Allure 10 km : 3 × 2 000 m', key_session: true,
    description: '2 000 m en 7:44–7:52 (3:52–3:56/km), récupération 2 min. Séance la plus révélatrice du bloc.',
    blocks: [wu(15), strides(2), { repeat: 3, steps: [{ role: 'active', duration: m(2000), target: INTENSITIES.race.target, label: '2 000 m' }, trot(min(2))] }, cd(10)] },
  { key: 'spe-2x3000', category: 'run_quality', sport: 'run', title: 'Allure 10 km : 2 × 3 000 m', key_session: true,
    description: '3 000 m en 11:36–11:45 (3:52–3:55/km), récupération 3 min. Si la séance passe, sub 39 est réaliste.',
    blocks: [wu(15), strides(2), { repeat: 2, steps: [{ role: 'active', duration: m(3000), target: pace('3:55', '3:52'), label: '3 000 m' }, trot(min(3))] }, cd(10)] },
  { key: 'affutage-4x1000', category: 'run_quality', sport: 'run', title: 'Affûtage : 4 × 1 000 m allure course', key_session: true,
    description: '1 000 m en 3:52–3:54, récupération 2 min. Volume réduit, intensité conservée : on doit finir frais.',
    blocks: [wu(15), strides(2), { repeat: 4, steps: [{ role: 'active', duration: m(1000), target: pace('3:55', '3:52'), label: '1 000 m' }, trot(min(2))] }, cd(10)] },
  { key: 'activation', category: 'run_easy', sport: 'run', title: 'Activation : 20 min + 3 × 1 min allure course',
    description: 'Veille de course : 20 min très facile, 3 × 1 min à 3:54 récupération 1:30, puis 5 min. Préparer dossard, chaussures et gels.',
    blocks: [{ role: 'warmup', duration: min(20), target: INTENSITIES.easy.target, label: 'Footing très facile' },
      { repeat: 3, steps: [{ role: 'active', duration: min(1), target: pace('3:56', '3:52'), label: 'Allure course' }, trot(sec(90))] },
      { role: 'cooldown', duration: min(5), target: INTENSITIES.easy.target }] },
  { key: 'course', category: 'run_quality', sport: 'run', title: '10 km de Carquefou : objectif < 39:00', key_session: true,
    description: 'Échauffement 15 min + 3 lignes droites. Premier km en 3:55 sans se laisser emporter, puis 3:53–3:54 (passage au 5e km en 19:30). Après le 7e km, accélérer si les jambes le permettent.',
    blocks: [wu(15, 'Échauffement en footing'), strides(3),
      { role: 'active', duration: m(10_000), target: pace('3:55', '3:52'), label: '10 km : 3:53–3:54/km' }, cd(10)] },
];
/** Toutes les séances types du plan, par clé. */
export const SESSIONS: Readonly<Record<string, SessionDef>> = Object.fromEntries(SESSION_LIST.map((s) => [s.key, s]));

// --- Semaines ----------------------------------------------------------------------------------

export type PlanPhase = MacroCycle['phase'];
/** 0 = lundi … 6 = dimanche. */
export type DayIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export interface PlanWeek {
  phase: PlanPhase;
  title: string;
  focus: string;
  days: Partial<Record<DayIndex, readonly string[]>>;
}

/**
 * Deux semaines de reprise, du lundi 21 décembre 2026 au dimanche 3 janvier 2027. Rien avant le
 * mercredi 23 (retour de voyage). Uniquement de l'endurance : les tibias et le cœur se réhabituent.
 */
export const RESTART_WEEKS: readonly PlanWeek[] = [
  { phase: 'transition', title: 'Retour de voyage', focus: 'Reprise le mercredi 23. Deux footings souples, du vélo dès le 26 décembre, et la mobilité pour les tibias.',
    days: { 2: ['footing-30'], 3: ['mobilite'], 5: ['velo-ef-60'], 6: ['footing-35'] } },
  { phase: 'transition', title: 'Réactivation', focus: 'Trois sorties à pied faciles dont quatre lignes droites, deux sorties vélo. Aucune intensité avant le 4 janvier.',
    days: { 0: ['renfo'], 1: ['footing-35-ld'], 2: ['velo-ef-75'], 3: ['footing-35'], 4: ['mobilite'], 5: ['velo-ef-60'], 6: ['sortie-50'] } },
];

/**
 * La préparation, de la première à la dernière semaine. Elle est alignée sur la FIN : si la course
 * laisse moins de semaines, les premières sautent ; si elle en laisse plus, la première est répétée.
 */
export const PREP_WEEKS: readonly PlanWeek[] = [
  { phase: 'base', title: 'Remise en route', focus: 'Retour du rythme par un fartlek. Trois sorties à pied, le vélo apporte le volume sans impact.',
    days: { 0: ['renfo'], 1: ['fartlek-10x1'], 2: ['velo-ef-75'], 3: ['footing-35'], 4: ['mobilite'], 5: ['velo-ef-60'], 6: ['sortie-55'] } },
  { phase: 'base', title: 'Seuil', focus: 'Premier seuil, prudent. Vélo tempo pour le travail aérobie sans impact.',
    days: { 0: ['renfo'], 1: ['seuil-3x8'], 2: ['velo-sst-2x15'], 3: ['footing-30'], 4: ['mobilite'], 5: ['velo-ef-60'], 6: ['sortie-60'] } },
  { phase: 'base', title: 'VMA et seuil', focus: 'Deux séances de qualité à pied, le samedi reste sur le vélo pour épargner les tibias.',
    days: { 0: ['renfo'], 1: ['vma-12x400'], 2: ['velo-ef-75'], 3: ['seuil-2x12'], 4: ['mobilite'], 5: ['velo-ef-60'], 6: ['sortie-50'] } },
  { phase: 'base', title: 'Assimilation et test', focus: 'Volume réduit, PMA à vélo, puis test 3 000 m pour recaler les allures.',
    days: { 0: ['mobilite'], 1: ['footing-35-ld'], 2: ['velo-pma-5x3'], 3: ['footing-30'], 4: ['renfo'], 5: ['test-3000'], 6: ['sortie-50'] } },
  { phase: 'build', title: 'Spécifique 1', focus: 'Première séance à allure 10 km, seuil en soutien. Le samedi reste sur le vélo : le volume à pied remonte d’abord par la qualité.',
    days: { 0: ['renfo'], 1: ['spe-5x1000'], 2: ['velo-ef-75'], 3: ['seuil-3x10'], 4: ['mobilite'], 5: ['velo-ef-60'], 6: ['sortie-60'] } },
  { phase: 'build', title: 'Spécifique 2', focus: 'Allure cible sur 6 × 1 000 m, rappel de VMA.',
    days: { 0: ['renfo'], 1: ['spe-6x1000'], 2: ['velo-ef-60'], 3: ['vma-8x500'], 4: ['mobilite'], 5: ['footing-30-ld'], 6: ['sortie-60'] } },
  { phase: 'build', title: 'Spécifique 3 : pic de volume', focus: 'Semaine la plus chargée : 3 × 2 000 m et seuil continu.',
    days: { 0: ['renfo'], 1: ['spe-3x2000'], 2: ['velo-ef-75'], 3: ['seuil-20'], 4: ['mobilite'], 5: ['footing-30'], 6: ['sortie-65'] } },
  { phase: 'peak', title: 'Dernier gros bloc', focus: '2 × 3 000 m à allure course : la séance de confirmation. Le volume commence à baisser.',
    days: { 0: ['mobilite'], 1: ['spe-2x3000'], 2: ['velo-ef-60'], 3: ['footing-35-ld'], 4: ['renfo'], 5: ['footing-30'], 6: ['sortie-55'] } },
  { phase: 'taper', title: 'Affûtage et course', focus: 'Volume divisé par deux, intensité conservée. Dormir, bien manger, ne rien tester de nouveau.',
    days: { 0: ['mobilite'], 1: ['affutage-4x1000'], 2: ['velo-ef-45'], 3: ['footing-30-ld'], 5: ['activation'], 6: ['course'] } },
];

export type RaceDateProblem = 'invalid' | 'not_sunday' | 'too_early' | 'too_late';
export const RACE_DATE_PROBLEM_TEXT: Record<RaceDateProblem, string> = {
  invalid: 'Date invalide.',
  not_sunday: 'Le plan place la course un dimanche : choisis un dimanche.',
  too_early: 'Trop tôt : il faut au moins 6 semaines de préparation après le 4 janvier.',
  too_late: 'Trop tard pour ce plan : au plus 14 semaines après le 4 janvier.',
};
const MIN_PREP_WEEKS = 6;
const MAX_PREP_WEEKS = 14;

/** Jour de la semaine, 0 = lundi. Calcul en UTC : indépendant du fuseau de l'appareil. */
export const dayIndex = (date: ISODate): DayIndex => ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) as DayIndex;

export function raceDateProblem(raceDate: string): RaceDateProblem | null {
  const date = parseISODate(raceDate);
  if (date === null) return 'invalid';
  if (dayIndex(date) !== 6) return 'not_sunday';
  const weeks = diffDays(PREP_START, addDays(date, -6)) / 7 + 1;
  if (weeks < MIN_PREP_WEEKS) return 'too_early';
  if (weeks > MAX_PREP_WEEKS) return 'too_late';
  return null;
}

export interface ScheduledWeek extends PlanWeek {
  /** Lundi de la semaine. */
  start: ISODate;
  /** Numéro affiché : S1 = semaine de reprise du 21 décembre. */
  number: number;
}
/** Toutes les semaines du plan, datées, de la reprise à la semaine de course. */
export function scheduleWeeks(raceDate: ISODate): ScheduledWeek[] {
  const prepCount = diffDays(PREP_START, addDays(raceDate, -6)) / 7 + 1;
  const prep: PlanWeek[] = prepCount >= PREP_WEEKS.length
    ? [...Array.from({ length: prepCount - PREP_WEEKS.length }, () => PREP_WEEKS[0] as PlanWeek), ...PREP_WEEKS]
    : PREP_WEEKS.slice(PREP_WEEKS.length - prepCount);
  return [...RESTART_WEEKS, ...prep].map((week, i) => ({
    ...week, number: i + 1, start: i < RESTART_WEEKS.length ? addDays(PLAN_START, 7 * i) : addDays(PREP_START, 7 * (i - RESTART_WEEKS.length)),
  }));
}

// --- Construction des séances du calendrier -------------------------------------------------------

function toBlocks(specs: readonly BlockSpec[], prefix: string): WorkoutBlock[] {
  let n = 0;
  const id = (): BlockId => `${prefix}-b${n++}` as BlockId;
  const step = (s: StepSpec): StepBlock => ({
    kind: 'step', id: id(), role: s.role, duration: s.duration, target: s.target, profile: s.profile ?? 'steady', ...(s.label !== undefined ? { label: s.label } : {}),
  });
  return specs.map((spec): WorkoutBlock => {
    if (!('repeat' in spec)) return step(spec);
    const repeat: RepeatBlock = { kind: 'repeat', id: id(), count: spec.repeat, steps: spec.steps.map(step) };
    return repeat;
  });
}

/** Allure seuil retenue par le plan quand l'athlète n'a pas déclaré la sienne : 4:10/km. */
export const PLAN_THRESHOLD_SPEED_MPS = 1000 / paceSeconds('4:10');
/**
 * Seuils de l'athlète à une date, complétés par l'allure seuil du plan s'il n'en a pas : les allures
 * du plan sont absolues, le seuil ne sert qu'à en déduire durées, distances et charge prévues.
 */
export function planThresholds(athlete: Pick<Athlete, 'thresholds'> | null, date: ISODate): ResolvedThresholds {
  const th = thresholdsAt(athlete ?? { thresholds: [] }, date);
  if (th.bySport.run?.thresholdSpeedMps !== undefined) return th;
  return { ...th, bySport: { ...th.bySport, run: { ...th.bySport.run, thresholdSpeedMps: PLAN_THRESHOLD_SPEED_MPS } } };
}

export interface BuildContext {
  raceDate: ISODate;
  athleteId: AthleteId;
  athlete: Pick<Athlete, 'thresholds'> | null;
  now: ISODateTime;
}
export interface BuiltPlan {
  weeks: ScheduledWeek[];
  workouts: Workout[];
  /** Phases à placer dans la saison : une par suite de semaines de même nature. */
  phases: MacroCycle[];
  race: RaceEvent;
}

const PHASE_NAMES: Record<PlanPhase, string> = {
  transition: 'Reprise', base: 'Développement', build: 'Spécifique 10 km', peak: 'Dernier bloc', taper: 'Affûtage', race: 'Course',
};

/**
 * Toutes les séances et phases du plan pour une date de course. Les identifiants sont stables
 * (« carq-2027-01-05-seuil-3x8 ») : réinstaller le même plan ne crée aucun doublon.
 */
export function buildPlan(ctx: BuildContext, planId: PlanId): BuiltPlan {
  const weeks = scheduleWeeks(ctx.raceDate);
  const workouts: Workout[] = [];
  for (const week of weeks) {
    for (const [day, keys] of Object.entries(week.days) as [string, readonly string[]][]) {
      const date = addDays(week.start, Number(day));
      keys.forEach((key, order) => {
        const session = SESSIONS[key];
        if (session === undefined) throw new Error(`Séance inconnue dans le plan : ${key}`);
        const id = `${PLAN_PREFIX}${date}-${key}` as WorkoutId;
        const blocks = toBlocks(session.blocks, id);
        const { metrics } = plannedMetrics({ sport: session.sport, blocks }, planThresholds(ctx.athlete, date));
        workouts.push({
          id, athleteId: ctx.athleteId, planId, date, order, sport: session.sport, title: session.title, description: session.description,
          blocks, planned: metrics, activityId: null, matchedBy: null, createdAt: ctx.now, updatedAt: ctx.now,
        });
      });
    }
  }
  const phases: MacroCycle[] = [];
  for (const week of weeks) {
    const last = phases[phases.length - 1];
    const end = week.phase === 'taper' ? ctx.raceDate : addDays(week.start, 6);
    if (last !== undefined && last.phase === week.phase) phases[phases.length - 1] = { ...last, endDate: end };
    else phases.push({ id: `${PLAN_PREFIX}phase-${week.start}` as MacroCycle['id'], planId, parentId: null, level: 'macro', phase: week.phase, name: PHASE_NAMES[week.phase], startDate: week.start, endDate: end });
  }
  const race: RaceEvent = {
    id: RACE_EVENT_ID, name: GOAL.raceName, date: ctx.raceDate, priority: 'A', format: 'run', legs: { run: GOAL.distanceM },
    goal: { timeS: GOAL.targetTimeS, note: `Sub 39 : 3:54/km (plan v${PLAN_VERSION})` },
  };
  return { weeks, workouts, phases, race };
}

/**
 * Écart entre les séances du plan présentes dans le calendrier et celles d'un plan à jour : séances
 * à venir manquantes, et séances non réalisées qui n'existent plus dans la nouvelle version. Les
 * séances déjà rapprochées d'une activité ne comptent jamais : elles restent dans l'historique.
 */
export function planDiff(existing: Iterable<{ id: string; date: ISODate; activityId: Workout['activityId'] }>, built: Pick<BuiltPlan, 'workouts'>, today: ISODate): { missing: number; obsolete: number } {
  const ids = new Set<string>();
  const unlinked = new Set<string>();
  for (const w of existing) {
    if (!isPlanWorkout(w.id)) continue;
    ids.add(w.id);
    if (w.activityId === null) unlinked.add(w.id);
  }
  const fresh = new Set<string>(built.workouts.map((w) => w.id));
  return {
    missing: built.workouts.filter((w) => w.date >= today && !ids.has(w.id)).length,
    obsolete: [...unlinked].filter((id) => !fresh.has(id)).length,
  };
}

/** Sert aux séances ajoutées à la main par l'athlète : elles ne portent jamais le préfixe du plan. */
export const userWorkoutId = (): WorkoutId => newId<WorkoutId>();
