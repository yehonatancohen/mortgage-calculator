/**
 * The rates page's data as a CSV, for journalists and sites that want to chart or quote it
 * (linked from /ribit-mashkanta-hayom/). Static, rebuilt with every deploy from data/*.json.
 * UTF-8 with BOM so Excel opens the Hebrew headers correctly.
 */
import type { APIRoute } from 'astro';
import { datasets, ratesHistory } from '../../../lib/data';

export const GET: APIRoute = () => {
  const fu = ratesHistory.series.fixedUnlinked;
  const fl = ratesHistory.series.fixedLinked;
  const linked = new Map(fl.points.map((p) => [p.period, p.value]));
  const lines = [
    `חודש,${fu.label} (%),${fl.label} (%)`,
    ...fu.points.map((p) => `${p.period},${p.value},${linked.get(p.period) ?? ''}`),
    '',
    `ממוצע לפי מסלול לחודש ${datasets.rates.period.value},ריבית (%)`,
    ...Object.values(datasets.rates.tracks as Record<string, { label: string; value: number }>).map((t) => `${t.label},${t.value}`),
    '',
    'מקור: בנק ישראל. עיבוד: תכל\'ס משכנתא https://tachles-mashkanta.co.il/ribit-mashkanta-hayom/',
  ];
  return new Response('﻿' + lines.join('\r\n') + '\r\n', {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'inline; filename="ribit-mashkanta.csv"',
    },
  });
};
