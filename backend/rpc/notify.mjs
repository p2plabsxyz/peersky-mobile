// Backend to app pushes. The app polls PeerChat as a safety net, but a poll
// means a message can sit for a second before it shows, which reads as lag.
// This lets the backend say "something changed" the moment it happens.
let send = null

export function setAppNotifier (notifier) {
  send = typeof notifier === 'function' ? notifier : null
}

export function notifyApp (command, payload = {}) {
  if (!send) return
  try {
    send(command, payload)
  } catch (error) {
    console.error('[rpc] Unable to notify the app:', error)
  }
}

// Calls the app answers, such as the phone's AI engine (llama.rn runs on the
// app's side). Each waits for the reply, or fails after timeoutMs.
let request = null

export function setAppCaller (caller) {
  request = typeof caller === 'function' ? caller : null
}

export function callApp (command, payload = {}, { timeoutMs = 15000 } = {}) {
  if (!request) return Promise.reject(appCallError('ERR_NO_APP', 'The app is not there to answer'))
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(appCallError('ERR_TIMEOUT', 'The app did not answer in time')), timeoutMs)
    Promise.resolve()
      .then(() => request(command, payload))
      .then(
        (reply) => { clearTimeout(timer); resolve(reply) },
        (error) => { clearTimeout(timer); reject(error) }
      )
  })
}

function appCallError (code, message) {
  const error = new Error(message)
  error.code = code
  return error
}
