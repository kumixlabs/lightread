declare global {
  const __APP_VERSION__: string;
  const __APP_VERSION_DATE__: string | null;

  interface Window {
    __lightread?: {
      openFile: () => Promise<void>;
      openFolder: () => Promise<void>;
    };
  }
}

export {};
