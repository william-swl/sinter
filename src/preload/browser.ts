/// <reference lib="dom" />
import { ipcRenderer } from 'electron'
// Read-only guest. No application API is exposed to the page world.
ipcRenderer.on('guest:read', (_event, id: string) => {
  const selected = window.getSelection()?.toString().trim().slice(0, 12000) ?? ''
  ipcRenderer.send('guest:content', id, selected, document.documentElement.outerHTML.slice(0, 4000000))
})
