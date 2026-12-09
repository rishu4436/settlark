export class SignerMissingError extends Error {
  constructor() {
    super("WORKER_SIGNER_KEY not configured");
    this.name = "SignerMissingError";
  }
}

export class ExecutionDisabledError extends Error {
  constructor(flag: "PAYROLL_EXECUTION" | "SUBSCRIPTION_EXECUTION") {
    super(`${flag} is not "true"`);
    this.name = "ExecutionDisabledError";
  }
}

export class PermanentJobError extends Error {
  readonly permanent = true;
  constructor(message: string) {
    super(message);
    this.name = "PermanentJobError";
  }
}

export function asError(error: unknown): Error {
  if (error instanceof Error) return error;
  return new Error("unknown error");
}
