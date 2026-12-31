type NetworkListener = (online: boolean) => void

const listeners = new Set<NetworkListener>()
let started = false
let online = typeof navigator === 'undefined' ? true : navigator.onLine

function emit() {
  for (const listener of listeners) listener(online)
}

function readOnline() {
  return typeof navigator === 'undefined' ? true : navigator.onLine
}

export function isNetworkOnline(): boolean {
  return online
}

export function refreshNetworkStatus(): boolean {
  online = readOnline()
  emit()
  return online
}

export function subscribeNetwork(listener: NetworkListener): () => void {
  listeners.add(listener)
  listener(online)
  return () => {
    listeners.delete(listener)
  }
}

export function startNetworkWatch() {
  if (started || typeof window === 'undefined') return
  started = true
  online = readOnline()
  window.addEventListener('online', () => {
    online = true
    emit()
  })
  window.addEventListener('offline', () => {
    online = false
    emit()
  })
}
