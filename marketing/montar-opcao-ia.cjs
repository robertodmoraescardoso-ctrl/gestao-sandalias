const { chromium } = require('playwright'); const fs = require('fs');
const F = '/tmp/claude-0/-home-user/73cf47c6-e3d6-5a81-96b0-f522fb31b676/scratchpad/ia';
const S = '/tmp/claude-0/-home-user/73cf47c6-e3d6-5a81-96b0-f522fb31b676/scratchpad/postagens-ia';
// s1 presentes, s2 galho, s3 praia, s4 areia, st1 presentes, st2 praia
const mapa = { s1:'p1.png', s2:'p2.png', s3:'p3.png', s4:'p4.png', st1:'p1.png', st2:'p3.png' };
// o story 2 falava de preto e bordo, que so faz sentido mostrando o produto.
// Sem produto na imagem, o texto muda.
const textos = { st2: { fina:'O VERÃO É AGORA', forte:'DA ÁRVORE\nPRA AREIA' } };
(async () => {
fs.mkdirSync(S, { recursive: true });
const b = await chromium.launch({ args: ['--no-sandbox'] });
const p = await b.newPage();
const erros = []; p.on('pageerror', e => erros.push(e.message));
await p.goto('file:///home/user/gestao-sandalias/marketing/artes-natal.html');
await p.waitForTimeout(3500);
for (const [id, arq] of Object.entries(mapa)) {
  const d = fs.readFileSync(`${F}/${arq}`).toString('base64');
  await p.evaluate(async ([i, b64, t]) => {
    const o = window.BEBLUE.artes[i];
    await o.porUrl('data:image/png;base64,' + b64);
    if (t) { Object.assign(o.estado, t); o.redesenha(); }
  }, [id, d, textos[id] || null]);
}
await p.waitForTimeout(500);
for (const id of Object.keys(mapa)) {
  const d = await p.evaluate(i => document.getElementById('cv-'+i).toDataURL('image/png').split(',')[1], id);
  fs.writeFileSync(`${S}/beblue-natal-ia-${id}.png`, Buffer.from(d, 'base64'));
}
console.log('erros:', erros.length ? erros.join(' | ') : 'nenhum');
await b.close(); })();
