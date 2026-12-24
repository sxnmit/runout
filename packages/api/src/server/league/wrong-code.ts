// Kept apart from handle.ts so route files can throw it without importing the handler.

/** Thrown by a "code" route when the code fits nothing: counted and blocked per `scope` like a wrong operator key. */
export class WrongCode extends Error {
  readonly scope: string;
  constructor(scope: string) {
    super("wrong code");
    this.scope = scope;
  }
}
