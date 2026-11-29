/** A feature whose API key is missing. The app carries on in its built-in mode. */
export class KeyNotSet extends Error {
  constructor(public feature: string) { super('key not set'); }
}

/** An outside service answered with an error. */
export class Upstream extends Error {
  constructor(public service: string, public status: number, detail: string) {
    super(service + ' answered ' + status + ': ' + detail.slice(0, 300));
  }
}
