import { EventEmitter } from 'events'
import b4a from 'b4a'
import HyperDHTmDNS from '@p2plabs/hyperdht-mdns'
import { createMobileMDNSOptions } from '../hyper/mobile-mdns.mjs'

// The AI mesh's discovery on the local network: a LAN DHT of its own, made the
// way hyper/lan-discovery.mjs makes the private store's, with the phone's mDNS
// adapter, a random free port and a key made up for each network. Devices
// prove who they are inside the mesh's own channel, so that key says nothing
// about this phone.
//
// The Mesh is handed this object once and keeps it while it runs. The
// instance under it starts with the first mesh joined, goes with the last one
// left, and is made again on a network change, with every topic joined again
// on the new one.
const PORT_MIN = 49800
const PORT_MAX = 60000
const PORT_ATTEMPTS = 5

export class MeshLAN extends EventEmitter {
  constructor ({
    createLAN = (options) => new HyperDHTmDNS({ ...options, mdnsOptions: createMobileMDNSOptions(options.host) }),
    localHost = defaultLocalHost,
    pickPort = randomPort,
    logger = console
  } = {}) {
    super()
    this.createLAN = createLAN
    this.localHost = localHost
    this.pickPort = pickPort
    this.logger = logger
    this.lan = null
    this.topics = new Map()
    this.starting = null
    this.destroyed = false
    // Every socket here is the mesh's alone, so the Mesh closes each one
    // when its connection ends, as it does on a LAN of its own.
    this.closeSockets = true
    this._onconnection = (socket, info) => this.emit('connection', socket, info)
    this._onwarning = (error) => this.emit('warning', error)
  }

  get host () {
    return this.lan?.host || null
  }

  get available () {
    return !!this.lan && !this.lan.destroyed
  }

  join (topic, opts = {}) {
    const id = b4a.toString(topic, 'hex')
    if (this.destroyed || this.topics.has(id)) return null
    this.topics.set(id, { topic, opts })
    if (this.available) this._join(this.lan, topic, opts)
    else this._start()
    return null
  }

  // In no mesh at all, the phone is not on the local network either. The
  // next mesh joined starts it again.
  async leave (topic) {
    this.topics.delete(b4a.toString(topic, 'hex'))
    if (!this.available) return
    if (this.topics.size === 0) await this._drop()
    else await this.lan.leave(topic).catch(() => {})
  }

  /**
   * After a network change: an instance bound to an address the phone no
   * longer has goes, and a new one starts on the new address. With no address
   * at all nothing changes until one comes back.
   */
  async follow () {
    if (this.starting) await this.starting
    if (this.destroyed || this.topics.size === 0) return
    const host = this.localHost()
    if (!host) return
    if (this.available && this.lan.host === host) return
    await this._drop()
    await this._start()
  }

  async destroy () {
    if (this.destroyed) return
    this.destroyed = true
    this.topics.clear()
    if (this.starting) await this.starting
    await this._drop()
  }

  _join (lan, topic, opts) {
    try {
      lan.join(topic, opts)
    } catch (error) {
      this._onwarning(error)
    }
  }

  _start () {
    if (!this.starting) this.starting = this._open().finally(() => { this.starting = null })
    return this.starting
  }

  async _open () {
    const host = this.localHost()
    if (!host) {
      this.logger.warn('[AI mesh] No network to find devices on nearby yet')
      return
    }
    let failure = null
    for (let tries = 0; tries < PORT_ATTEMPTS && !this.destroyed; tries++) {
      let next = null
      try {
        next = this.createLAN({ host, port: this.pickPort() })
        next.on('connection', this._onconnection)
        next.on('warning', this._onwarning)
        // Never thrown: an 'error' nobody listens for would throw.
        next.on('error', this._onwarning)
        await next.ready()
        if (this.destroyed || this.topics.size === 0) {
          await this._close(next)
          return
        }
        this.lan = next
        for (const { topic, opts } of this.topics.values()) this._join(next, topic, opts)
        return
      } catch (error) {
        failure = error
        if (next) await this._close(next)
        if (!isPortInUse(error)) break
      }
    }
    if (failure) this.logger.warn(`[AI mesh] Local discovery unavailable: ${failure?.message || failure}`)
  }

  async _drop () {
    const lan = this.lan
    this.lan = null
    if (lan) await this._close(lan)
  }

  async _close (lan) {
    await Promise.resolve().then(() => lan.destroy()).catch(() => {})
    lan.off('connection', this._onconnection)
    lan.off('warning', this._onwarning)
  }
}

function defaultLocalHost () {
  try {
    return HyperDHTmDNS.selectLocalIPv4()
  } catch {
    return null
  }
}

function randomPort () {
  return PORT_MIN + Math.floor(Math.random() * (PORT_MAX - PORT_MIN + 1))
}

function isPortInUse (error) {
  const message = String(error?.message || error).toLowerCase()
  return message.includes('already in use') || message.includes('eaddrinuse')
}
