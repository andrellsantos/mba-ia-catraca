// Confere os artefatos de especificação e avaliação. Roda no host, só com Node (sem dependências).
// Sai com 1 e uma mensagem por problema; sai com 0 e uma linha de resumo quando tudo confere.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const errors = [];
const fail = (msg) => errors.push(msg);
const read = (rel) => readFileSync(join(root, rel), 'utf8').replace(/\r\n/g, '\n');
const lines = (text) => text.split('\n');

// Trecho de um documento que começa em `## <titulo>` e vai até o próximo `## ` (ou o fim).
function section(text, title) {
  const out = [];
  let inside = false;
  for (const line of lines(text)) {
    if (line.startsWith('## ')) inside = line.trim() === `## ${title}`;
    else if (inside) out.push(line);
  }
  return out.join('\n');
}

const featuresDir = join(root, 'docs', 'features');
const featureFolders = readdirSync(featuresDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name);
// F2 -> pasta "f2-eventos"
const folderOf = (fid) => featureFolders.find((d) => d.startsWith(`${fid.toLowerCase()}-`));

// --- PRD: critérios, arestas e critérios cross-feature -----------------------------------------
const prd = read('docs/prd.md');
const criteria = lines(section(prd, 'Critérios de aceite'));

const rules = new Set();
for (const l of criteria) {
  const m = l.match(/^- \*\*\S+\*\* \((R\d+(?:, R\d+)*)\)/);
  if (m) m[1].split(', ').forEach((r) => rules.add(r));
}
for (let n = 1; n <= 13; n++) {
  const r = `R${String(n).padStart(2, '0')}`;
  if (!rules.has(r)) fail(`PRD: nenhum critério de aceite cita ${r}`);
}

const edges = lines(prd)
  .map((l) => l.match(/^- (F\d)->(F\d):/))
  .filter(Boolean)
  .map((m) => `${m[1]}->${m[2]}`);
if (edges.length === 0) fail('PRD: nenhuma aresta "- Fx->Fy:" encontrada no grafo de dependências');

const xfs = new Map(); // XF-01 -> F1->F2
for (const l of criteria) {
  const m = l.match(/^- \*\*(XF-\d+)\*\* \((F\d->F\d)\)/);
  if (m) xfs.set(m[1], m[2]);
}
for (const e of edges) {
  if (![...xfs.values()].includes(e)) fail(`PRD: a aresta ${e} não tem critério cross-feature (XF)`);
}
for (const [id, e] of xfs) {
  if (!edges.includes(e)) fail(`PRD: ${id} cita a aresta ${e}, que não existe no grafo de dependências`);
}

const featureCriteria = criteria
  .map((l) => l.match(/^- \*\*(F\d-AC\d+)\*\*/))
  .filter(Boolean)
  .map((m) => m[1]);

// --- Contratos: itens e mapeamento -------------------------------------------------------------
const mapped = new Map(); // critério ou XF -> pasta do contrato que o mapeia
for (const folder of featureFolders) {
  const rel = `docs/features/${folder}/contrato.md`;
  if (!existsSync(join(root, rel))) {
    fail(`${rel}: arquivo ausente`);
    continue;
  }
  const text = read(rel);
  const defined = new Set([...text.matchAll(/^\| (F\d-[CP]\d+) \|/gm)].map((m) => m[1]));
  const mapping = section(text, 'Mapeamento');
  if (!mapping.trim()) fail(`${rel}: sem seção "## Mapeamento"`);
  for (const row of lines(mapping)) {
    const cells = row.split('|').map((c) => c.trim());
    const key = (cells[1] || '').match(/^(F\d-AC\d+|XF-\d+)\b/);
    if (!key) continue;
    mapped.set(key[1], folder);
    const items = [...(cells[2] || '').matchAll(/F\d-[CP]\d+/g)].map((m) => m[0]);
    if (items.length === 0) fail(`${rel}: ${key[1]} sem itens no mapeamento`);
    for (const it of items) if (!defined.has(it)) fail(`${rel}: ${key[1]} cita ${it}, que não existe no contrato`);
  }
}
for (const id of featureCriteria) {
  const folder = mapped.get(id);
  if (!folder) fail(`contratos: ${id} não está em nenhum mapeamento`);
  else if (folder !== folderOf(id.slice(0, 2))) fail(`contratos: ${id} está mapeado no contrato de ${folder}, não no da própria feature`);
}
for (const [id, edge] of xfs) {
  const folder = mapped.get(id);
  const consumer = folderOf(edge.slice(-2));
  if (!folder) fail(`contratos: ${id} (${edge}) não está em nenhum mapeamento`);
  else if (folder !== consumer) fail(`contratos: ${id} (${edge}) deveria estar no contrato da consumidora (${consumer}), está em ${folder}`);
}

// --- Estado e relatórios -----------------------------------------------------------------------
const latestReport = (folder) => {
  const dir = join(featuresDir, folder, 'relatorios');
  if (!existsSync(dir)) return null;
  return readdirSync(dir).filter((f) => f.endsWith('.md')).sort().at(-1) ?? null;
};

let estado = null;
try {
  estado = JSON.parse(read('docs/estado.json')).features;
  if (!Array.isArray(estado)) throw new Error('"features" não é uma lista');
} catch (err) {
  fail(`docs/estado.json: ${err.message}`);
}
for (const f of estado ?? []) {
  const folder = folderOf(f.id ?? '');
  if (!folder) {
    fail(`docs/estado.json: ${f.id} não tem pasta em docs/features`);
    continue;
  }
  if (f.relatorio == null) {
    if (f.status !== 'pendente') fail(`docs/estado.json: ${f.id} está "${f.status}" mas não aponta relatório`);
    continue;
  }
  const dir = `docs/features/${folder}/relatorios/`;
  if (!f.relatorio.startsWith(dir) || !existsSync(join(root, f.relatorio))) {
    fail(`docs/estado.json: ${f.id} aponta ${f.relatorio}, que não existe em ${dir}`);
  } else if (f.relatorio !== dir + latestReport(folder)) {
    fail(`docs/estado.json: ${f.id} não aponta o relatório mais recente (${latestReport(folder)})`);
  }
}

// Cada relatório commitado tem exatamente 1 commit (relatórios são imutáveis). Arquivo ainda não commitado é ignorado.
for (const folder of featureFolders) {
  const dir = join(featuresDir, folder, 'relatorios');
  if (!existsSync(dir)) continue;
  for (const name of readdirSync(dir)) {
    const rel = `docs/features/${folder}/relatorios/${name}`;
    if (!/^\d{4}-\d{2}-\d{2}T\d{4}-[0-9a-f]{7}\.md$/.test(name)) fail(`${rel}: nome fora do padrão AAAA-MM-DDTHHMM-<sha7>.md`);
    let log;
    try {
      log = execFileSync('git', ['log', '--format=%h', '--', rel], { cwd: root, encoding: 'utf8' });
    } catch (err) {
      fail(`${rel}: não foi possível ler o histórico no git (${err.message.split('\n')[0]})`);
      continue;
    }
    const commits = log.split('\n').filter(Boolean).length;
    if (commits > 1) fail(`${rel}: ${commits} commits; um relatório commitado não pode ser editado`);
  }
}

// --- Compose de produção: atraso do gateway só no compose de testes ----------------------------
if (read('compose.yaml').includes('GATEWAY_DELAY_SCALE')) {
  fail('compose.yaml: GATEWAY_DELAY_SCALE só pode existir em compose.test.yaml (o modo padrão tem os atrasos reais)');
}

if (errors.length) {
  for (const e of errors) console.error(`check-artifacts: ${e}`);
  process.exit(1);
}
console.log(`check-artifacts: ok (${edges.length} arestas, ${xfs.size} XF, ${featureCriteria.length} critérios de feature, ${featureFolders.length} contratos)`);
