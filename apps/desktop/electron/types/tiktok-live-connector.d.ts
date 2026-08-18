declare module "tiktok-live-connector" {
  import { EventEmitter } from "events";

  interface WebcastPushConnectionOptions {
    processInitialData?: boolean;
    enableExtendedGiftInfo?: boolean;
    enableWebsocketUpgrade?: boolean;
    requestPollingIntervalMs?: number;
    clientParams?: Record<string, unknown>;
    requestHeaders?: Record<string, unknown>;
    websocketOptions?: Record<string, unknown>;
  }

  class WebcastPushConnection extends EventEmitter {
    constructor(uniqueId: string, options?: WebcastPushConnectionOptions);
    connect(): Promise<{ roomId: string }>;
    disconnect(): void;
  }

  export { WebcastPushConnection };
}

// v2.4.4 부터 레거시 API 는 서브패스로 옮겨졌다. 실제 사용은 생성/connect/disconnect/on 뿐이라
// 여기서 최소 형태만 선언한다(패키지 자체 타입은 번들 체인이라 TS 가 해석을 자주 놓친다).
declare module "tiktok-live-connector/legacy" {
  import { EventEmitter } from "events";

  class WebcastPushConnection extends EventEmitter {
    constructor(uniqueId: string, options?: Record<string, unknown>);
    connect(): Promise<{ roomId: string }>;
    disconnect(): void;
  }

  export { WebcastPushConnection };
}
