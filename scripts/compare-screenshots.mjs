import { access, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const directory = new URL('../ignored/screenshots/', import.meta.url)
const screens = [
  ['general', 'General'],
  ['medicine', 'Medicine'],
  ['travel', 'Travel'],
  ['random', 'Random'],
  ['general-menu', 'Меню · General'],
  ['medicine-menu', 'Меню · Medicine'],
  ['travel-menu', 'Меню · Travel'],
  ['random-menu', 'Меню · Random'],
  ['billing', 'Billing Address'],
  ['documents', 'Поиск документов'],
  ['labs-search', 'Анализы'],
  ['allergy', 'Аллергия'],
  ['random-expanded', 'Random · раскрытые разделы']
]
await Promise.all(
  screens.flatMap(([name]) =>
    ['web', 'android'].map((platform) =>
      access(new URL(`${platform}/${name}.png`, directory))
    )
  )
)
await writeFile(
  new URL('index.html', directory),
  `<!doctype html>
<html lang="ru">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Universe — веб и Android</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 24px; background: #1b1917; color: #ddd8d1; font: 16px system-ui; }
  h1 { font-size: 22px; }
  p { max-width: 850px; line-height: 1.5; }
  select { padding: 8px; font: inherit; background: #292624; color: inherit; }
  .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 16px; }
  main { display: flex; flex-wrap: wrap; gap: 24px; align-items: flex-start; position: relative; }
  figure { margin: 16px 0; width: 390px; max-width: 100%; }
  figcaption { margin-bottom: 12px; }
  .viewport { overflow: hidden; outline: 1px solid #514a44; }
  img { display: block; width: 100%; }
  .aligned .native .viewport { aspect-ratio: 390 / 775; }
  .aligned .native img { margin-top: -11.5384615%; }
  .overlay .native { position: absolute; top: 0; left: 0; opacity: var(--opacity, .5); }
  .overlay .native figcaption { visibility: hidden; }
  a { color: #c9a88c; }
</style>
<h1>Universe — мобильный веб и нативный Android</h1>
<p>13 пар снимков: одинаковые данные, Fira Sans и ширина 390 CSS px / dp, масштаб 3×.
Android снят с эмулятора, веб — Playwright Chromium. Можно совместить верхнюю границу
содержимого, убрав из просмотра системные панели Android (45 dp сверху, 24 dp снизу).
Высота доступного содержимого отличается; положения нижней строки и прокрутки могут различаться.
Снимки поездок используют текущую дату. Сейф на снимках закрыт.</p>
<div class="controls">
  <label>Экран <select id="screen">${screens.map(([name, label]) => `<option value="${name}">${label}</option>`).join('')}</select></label>
  <label><input id="align" type="checkbox" checked> Совместить верх</label>
  <label><input id="overlay" type="checkbox"> Наложение</label>
  <label>Android <input id="opacity" type="range" min="0" max="100" value="50"></label>
</div>
<main class="aligned">
  <figure><figcaption>Мобильный веб · Chromium</figcaption><div class="viewport"><img id="web" src="web/general.png" alt="Веб-версия"></div></figure>
  <figure class="native"><figcaption>Android 17 · Jetpack Compose</figcaption><div class="viewport"><img id="android" src="android/general.png" alt="Нативный Android"></div></figure>
</main>
<p><a id="full" href="web/general-full.png">Полная веб-страница</a></p>
<script>
  const main = document.querySelector('main')
  document.querySelector('#screen').addEventListener('change', (event) => {
    const name = event.target.value
    for (const platform of ['web', 'android']) document.querySelector('#' + platform).src = platform + '/' + name + '.png'
    const page = name.split('-')[0]
    const full = document.querySelector('#full')
    full.hidden = !['general', 'medicine', 'travel', 'random'].includes(page)
    full.href = 'web/' + page + '-full.png'
  })
  document.querySelector('#align').addEventListener('change', (event) => main.classList.toggle('aligned', event.target.checked))
  document.querySelector('#overlay').addEventListener('change', (event) => main.classList.toggle('overlay', event.target.checked))
  document.querySelector('#opacity').addEventListener('input', (event) => main.style.setProperty('--opacity', event.target.value / 100))
</script>
</html>`
)
console.log(fileURLToPath(new URL('index.html', directory)))
