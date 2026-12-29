import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import './base.css'
import { App } from './App'
import { parseTraces } from './parse'

const root = createRoot(document.getElementById('root')!)
async function init() {
  const examples = await Promise.all(
    ['research', 'research-v2', 'checkout', 'support'].map(async (name) => {
      const response = await fetch('./examples/' + name + '.json')
      if (!response.ok) throw new Error('Missing example ' + name)
      return parseTraces(await response.text())[0]
    }),
  )
  root.render(<App examples={examples} />)
}
init().catch((e) =>
  root.render(
    <main>
      <p role="alert">Could not load sample traces. {e.message}</p>
      <button onClick={() => location.reload()}>Reload</button>
    </main>,
  ),
)
