export interface Broker {
  close(): void;
}

export function shutdown(broker: Broker): void {
  broker.close();
}
