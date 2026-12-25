export class RequestTicket {
  readonly #issued = true;
}

export class LatestRequest {
  private latestTicket: RequestTicket | null = null;
  start(): RequestTicket {
    this.latestTicket = new RequestTicket();
    return this.latestTicket;
  }
  isLatest(ticket: RequestTicket): boolean {
    return this.latestTicket === ticket;
  }
  finish(ticket: RequestTicket): boolean {
    if (!this.isLatest(ticket)) return false;
    this.latestTicket = null;
    return true;
  }
  get pending(): boolean {
    return this.latestTicket !== null;
  }
}
