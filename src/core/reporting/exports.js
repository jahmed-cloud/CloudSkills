import PowerPoint from 'pptxgenjs';
import PDFDocument from 'pdfkit';
import { boardProposal } from './board.js';

function sections(p, r) {
  const cost = p.cost;
  const join = (...parts) => parts.filter(Boolean).join('  /  ');
  return [
    ['Decision requested', [
      ['Workload', p.workload], ['Proposal', p.summary],
      [p.requestedOutcome.replaceAll('-', ' '), p.decisionRequested],
      ['Scope', join(p.preparedBy, p.preparedAt, p.environment, p.region, p.scope)],
    ]],
    ['Architecture', [['Design', p.architecture.description], ...p.architecture.components.map(c => [c.provisioning, join(c.name, c.purpose, c.reference)])]],
    ['Requirements', p.requirements.map(x => [x.topic, join(x.requirement, x.source)])],
    ['Design decisions', p.decisions.filter(d => d.status !== 'superseded').map(d =>
      [join(d.id, d.status), join(d.topic, d.decision, d.rationale, d.alternatives && 'Alternative: ' + d.alternatives)])],
    ['Policy review', p.policy.length ? p.policy.map(x => [x.status, join(x.constraint, x.effect, x.source, x.notes)]) : [['Pending', 'No policy evidence recorded.']]],
    ['Monthly estimate', cost ? [
      ['Total', join(cost.currency + ' ' + r.cost.monthlyEstimate, cost.monthlyBudget != null && 'Budget ' + cost.currency + ' ' + cost.monthlyBudget)],
      ...cost.items.map(x => [cost.currency + ' ' + x.monthly, join(x.item, x.notes)]), ['Basis', cost.basis],
    ] : [['Pending', 'No estimate recorded.']]],
    ['Risks and mitigations', p.risks.map(x => [join(x.id, x.impact), join(x.risk, x.mitigation, x.owner)])],
    ['For the board', [...p.conditions.map(x => ['Condition', x]),
      ...p.openQuestions.map(x => [x.blocking ? 'Blocking' : 'Question', join(x.question, x.owner)]),
      ...r.unresolved.map(x => ['Unresolved', x])]],
    ['Evidence and limitations', [...p.limitations.map(x => ['Limitation', x]), ...p.sources.map(x => ['Source', x])]],
  ];
}

// Lay out both formats in points. Leave room for Office font substitution.
function wrap(doc, text, width, size, bold) {
  doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
  const lines = [];
  let line = '';
  for (const word of text.trim().split(/\s+/)) {
    if (line && doc.widthOfString(line + ' ' + word) > width) { lines.push(line); line = ''; }
    if (line) line += ' ';
    for (const char of word) {
      if (doc.widthOfString(line + char) > width) { lines.push(line); line = ''; }
      line += char;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export async function exportBoard(input, format) {
  const { proposal, readiness } = boardProposal(input);
  const doc = new PDFDocument({ autoFirstPage: false, size: [960, 540], margin: 0, info: { Title: proposal.workload, Author: 'CloudSkills' } });
  const deck = format === 'pptx' ? new PowerPoint() : null;
  if (deck) { deck.layout = 'LAYOUT_WIDE'; deck.author = 'CloudSkills'; deck.title = proposal.workload; }
  const chunks = [];
  doc.on('data', chunk => { if (!deck) chunks.push(chunk); });
  const done = new Promise((resolve, reject) => { doc.on('end', resolve); doc.on('error', reject); });
  let slide, page = 0, y;
  function bar(x, top, w, h, color) {
    if (deck) slide.addShape(deck.ShapeType.rect, { x: x/72, y: top/72, w: w/72, h: h/72, fill: { color }, line: { transparency: 100 } });
    else doc.rect(x, top, w, h).fill('#' + color);
  }
  function label(text, x, top, w, size, color, bold = false) {
    if (deck) slide.addText(text, { x: x/72, y: top/72, w: w/72, h: (size+5)/72, fontFace: 'Arial',
      fontSize: size, color, bold, margin: 0, paraSpaceAfter: 0, valign: 'top', fit: 'shrink', wrap: false });
    else doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor('#' + color).text(text, x, top, { lineBreak: false });
  }
  function start(title) {
    if (++page > 250) throw new Error('Provide a shorter proposal for export');
    if (deck) slide = deck.addSlide();
    else doc.addPage();
    bar(0, 0, 960, 104, '103044');
    bar(0, 104, 960, 4, '23B8A3');
    label('CLOUDSKILLS    /    ARCHITECTURE BOARD', 44, 20, 800, 12, '80E2D3', true);
    label(title, 44, 46, 850, 32, 'FFFFFF', true);
    label('Proposal for review', 44, 506, 500, 13, '476274');
    label(String(page).padStart(2, '0'), 870, 506, 60, 14, '007566', true);
    y = 128;
  }
  for (const [title, rows] of sections(proposal, readiness)) {
    let fresh = true;
    for (const [key, value] of rows) {
      if (!value) continue;
      const left = wrap(doc, key, 168, 15, true);
      const right = wrap(doc, value, 632, 18, false);
      while (left.length || right.length) {
        if (fresh || y + Math.min(13, Math.max(left.length, right.length))*25 + 20 > 490) start(title);
        fresh = false;
        const a = left.splice(0, 13), b = right.splice(0, 13);
        bar(44, y, 872, 1, 'D6E2E6');
        a.forEach((line, i) => label(line, 44, y+13+i*25, 190, 15, '007566', true));
        b.forEach((line, i) => label(line, 242, y+11+i*25, 675, 18, '18374A'));
        y += 20 + 25*Math.max(a.length, b.length);
      }
    }
  }
  doc.end();
  await done;
  return deck ? deck.write({ outputType: 'nodebuffer', compression: true }) : Buffer.concat(chunks);
}
