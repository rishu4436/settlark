declare module "settlark-injected-connector" {
  export function injected(parameters?: {
    shimDisconnect?: boolean;
    target?: () => {
      id: string;
      name: string;
      icon?: string;
      provider?: () => unknown;
    };
  }): import("wagmi").CreateConnectorFn;
}
