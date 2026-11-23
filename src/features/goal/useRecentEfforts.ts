// useRecentEfforts.ts — meilleurs 3 000, 5 000 et 10 000 m des sorties récentes, calculés sur leurs
// séries (lues dans la base locale, une activité à la fois). Le résultat d'une activité est gardé
// en mémoire : rouvrir l'onglet ne relit pas la base.
import { useEffect, useState } from 'react';
import { diffDays, type ActivityId, type CompletedActivity, type ISODate } from '../../domain/index.ts';
import { streamsReader } from '../../app/store.ts';
import { bestEffortS, PREDICTION_DISTANCES, PREDICTION_WINDOW_DAYS } from './model/progress.ts';

export interface Effort { activityId: ActivityId; date: ISODate; distanceM: number; timeS: number }
const cache = new Map<string, Effort[]>();
const cacheKey = (a: CompletedActivity): string => `${a.id}|${a.startTime}|${a.summary.movingS}`;

export function useRecentEfforts(activities: readonly CompletedActivity[], today: ISODate): { efforts: Effort[]; loading: boolean } {
  const runs = activities.filter((a) => a.sport === 'run' && a.hasStreams && a.localDate <= today && diffDays(a.localDate, today) <= PREDICTION_WINDOW_DAYS);
  const key = runs.map(cacheKey).sort().join(',');
  const [state, setState] = useState<{ key: string; efforts: Effort[] }>({ key: '', efforts: [] });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const all: Effort[] = [];
      for (const activity of runs) {
        let efforts = cache.get(cacheKey(activity));
        if (efforts === undefined) {
          efforts = [];
          try {
            const streams = await streamsReader.read(activity.id);
            if (streams?.speedMps !== undefined) {
              for (const distanceM of PREDICTION_DISTANCES) {
                const timeS = bestEffortS(streams.timeS, streams.speedMps, distanceM);
                if (timeS !== null) efforts.push({ activityId: activity.id, date: activity.localDate, distanceM, timeS });
              }
            }
          } catch { /* séries illisibles : l'activité ne compte simplement pas */ }
          cache.set(cacheKey(activity), efforts);
        }
        all.push(...efforts);
      }
      if (!cancelled) setState({ key, efforts: all });
    })();
    return () => { cancelled = true; };
    // `key` résume `runs` : relancer seulement quand l'ensemble des sorties récentes change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return { efforts: state.efforts, loading: state.key !== key };
}
