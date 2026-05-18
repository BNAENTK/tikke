import { GoogleProvider } from "./google.provider";
import type { ITranslationProvider } from "./translation-provider.interface";

export type TranslationProviderName = "google";

export function createProvider(
  name: TranslationProviderName,
  config: { libreUrl?: string; papagoProxyUrl?: string }
): ITranslationProvider {
  switch (name) {
    case "google":  return new GoogleProvider();
  }
}

export type { ITranslationProvider };
