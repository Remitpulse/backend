export interface Resource {
  [key: string]: any;
}
export declare const Errors: Record<number, { message: string }>;
export declare class Client {
  constructor(options: Record<string, unknown>);
  [method: string]: any;
}
export declare function networkPassphraseForX402(x402Network: string): string;
export declare function listResources(client: Client, start: number, limit: number): Promise<Resource[]>;
