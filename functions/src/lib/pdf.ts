/** Munkalap PDF (D-12): pdfmake + beágyazott Roboto (magyar ékezetek). */
import type { TDocumentDefinitions, Content } from 'pdfmake/interfaces';
import { VISIT_OUTCOME_LABELS, VISIT_STATUS_LABELS, WORK_ORDER_STATUS_LABELS } from '../../../shared/src/status';
import { formatDateTimeHu, formatRangeHu } from '../../../shared/src/time';
import type { VisitOutcome, VisitStatus, WorkOrderStatus } from '../../../shared/src/model';

// A pdfmake (és a pdfkit/fontkit lánc) csak PDF-készítéskor töltődik be: a Netlify Lambda (Node 22) nem tud
// require()-rel ESM-csomagot betölteni, így egy felső szintű import minden függvényt elrontana indításkor.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let pdfmakeReady: Promise<any> | null = null;
function loadPdfmake() {
  pdfmakeReady ??= (async () => {
    const [pmMod, robotoMod] = await Promise.all([import('pdfmake'), import('pdfmake/fonts/Roboto.js')]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pm = ((pmMod as any).default ?? pmMod) as any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    pm.addFonts((robotoMod as any).default ?? robotoMod);
    pm.setUrlAccessPolicy?.(() => false);
    return pm;
  })();
  return pdfmakeReady;
}

export type PdfVariant = 'customer' | 'internal';

export interface PdfVisit {
  start: number;
  end: number;
  technicianName: string;
  status: VisitStatus;
  outcome?: VisitOutcome | null;
  startedAt?: number | null;
  finishedAt?: number | null;
  workDone?: string | null;
  customerNote?: string | null;
  internalNote?: string | null;
  followupReason?: string | null;
}
export interface PdfWorkOrder {
  number: string;
  status: WorkOrderStatus;
  snapshot: {
    customerName: string;
    siteName: string;
    siteAddress: string;
    serviceName: string;
    contactName: string;
    contactEmail: string;
    contactPhone?: string;
    description: string;
  };
  completedAt?: number | null;
}

const PETROL = '#102B30';
const MINT = '#5EEAD4';

export function buildPdfDefinition(wo: PdfWorkOrder, visits: PdfVisit[], variant: PdfVariant, generatedAt: number): TDocumentDefinitions {
  const done = visits.filter((v) => v.status === 'completed' || v.status === 'in_progress');
  const kv = (k: string, v: string): Content[] => [{ text: k, color: '#4b6468' }, { text: v || '–', bold: true }];
  const visitBlocks: Content[] = done.map((v, i) => ({
    stack: [
      { text: `${i + 1}. kiszállás – ${formatRangeHu(v.start, v.end)}`, style: 'h3' },
      {
        table: {
          widths: [130, '*'],
          body: [
            kv('Technikus', v.technicianName),
            kv('Állapot', VISIT_STATUS_LABELS[v.status]),
            kv('Munka kezdete', v.startedAt ? formatDateTimeHu(v.startedAt) : '–'),
            kv('Munka befejezése', v.finishedAt ? formatDateTimeHu(v.finishedAt) : '–'),
            kv('Eredmény', v.outcome ? VISIT_OUTCOME_LABELS[v.outcome] : '–'),
            kv('Elvégzett munka', v.workDone ?? ''),
            kv('Megjegyzés az ügyfélnek', v.customerNote ?? ''),
            ...(v.outcome === 'followup_required' ? [kv('További kiszállás oka', v.followupReason ?? '')] : []),
            ...(variant === 'internal' ? [kv('Belső megjegyzés', v.internalNote ?? '')] : []),
          ],
        },
        layout: 'lightHorizontalLines',
      },
    ],
    margin: [0, 0, 0, 12],
  }));

  return {
    info: { title: `Munkalap ${wo.number}`, author: 'FieldFact Demo Szerviz Kft.', subject: variant === 'customer' ? 'Ügyfélpéldány' : 'Belső példány' },
    defaultStyle: { font: 'Roboto', fontSize: 10, color: PETROL },
    pageMargins: [40, 70, 40, 50],
    header: {
      margin: [40, 20, 40, 0],
      columns: [
        { text: 'FieldFact', fontSize: 18, bold: true, color: PETROL },
        { text: variant === 'customer' ? 'Munkalap – ügyfélpéldány' : 'Munkalap – BELSŐ PÉLDÁNY', alignment: 'right', margin: [0, 4, 0, 0], color: '#4b6468' },
      ],
    },
    footer: (page: number, count: number) => ({
      margin: [40, 10, 40, 0],
      columns: [
        { text: `FieldFact Demo Szerviz Kft. · Készült: ${formatDateTimeHu(generatedAt)}`, fontSize: 8, color: '#4b6468' },
        { text: `${page} / ${count}`, alignment: 'right', fontSize: 8, color: '#4b6468' },
      ],
    }),
    content: [
      { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 2, lineColor: MINT }], margin: [0, 0, 0, 10] },
      { text: `Munkalap: ${wo.number}`, style: 'h1' },
      { text: `Állapot: ${WORK_ORDER_STATUS_LABELS[wo.status]}${wo.completedAt ? ` · Lezárva: ${formatDateTimeHu(wo.completedAt)}` : ''}`, margin: [0, 0, 0, 12] },
      {
        table: {
          widths: [130, '*'],
          body: [
            kv('Ügyfél', wo.snapshot.customerName),
            kv('Objektum', wo.snapshot.siteName),
            kv('Cím', wo.snapshot.siteAddress),
            kv('Kapcsolattartó', [wo.snapshot.contactName, wo.snapshot.contactEmail, wo.snapshot.contactPhone].filter(Boolean).join(', ')),
            kv('Szolgáltatás', wo.snapshot.serviceName),
            kv('Feladat leírása', wo.snapshot.description),
          ],
        },
        layout: 'lightHorizontalLines',
        margin: [0, 0, 0, 16],
      },
      { text: 'Kiszállások', style: 'h2' },
      ...(visitBlocks.length ? visitBlocks : [{ text: 'Még nincs elvégzett kiszállás.', italics: true } as Content]),
    ],
    styles: {
      h1: { fontSize: 16, bold: true, margin: [0, 0, 0, 4] },
      h2: { fontSize: 13, bold: true, margin: [0, 6, 0, 8] },
      h3: { fontSize: 11, bold: true, margin: [0, 4, 0, 4] },
    },
  };
}

export async function renderPdf(def: TDocumentDefinitions): Promise<Buffer> {
  const pm = await loadPdfmake();
  const doc = pm.createPdf(def);
  return doc.getBuffer();
}
