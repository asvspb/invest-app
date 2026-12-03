/**
 * @fileoverview Shared error type for the portfolio ledger routes/store.
 */

export class StoreError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
