declare module '@homebridge/dbus-native/lib/message' {
  interface BusMessageFields {
    type: number;
    serial: number;
    path: string;
    interface: string;
    member: string;
    signature: string;
    body: unknown[];
  }

  /** The wire format of a message of the bus, which the test of the system accent writes and reads again */
  export function marshall(message: BusMessageFields): Buffer;
  export function unmarshall(buffer: Buffer): BusMessageFields;
}
