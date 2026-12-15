// song.yaml loading and validation (ADR-0013).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';
import type { FingeringOverride, Placement } from '../../src/core/fingering';
import type { SyncAnchor } from '../../src/core/sync';

export interface Sidecar {
  title: string;
  artist: string;
  source: { file: string; date?: string };
  bassTrack: string | number;
  tempo?: { note?: string | null };
  media?: {
    youtube?: { videoId?: string | null; songsterr?: { songId: number; revisionId: number }; sync?: SyncAnchor[] };
    music?: { source: string; offsetMs: number };
  };
  cover?: { album: string; itunesId?: number };
  chunks: { name: string; bars: [number, number] }[];
  fingeringOverrides?: FingeringOverride[];
  strings?: { unused?: number[]; place?: Placement[] };
  lyrics?: { source?: 'score' | 'text' | 'aligned' | 'none'; track?: string | number; text?: string; nudge?: { bar: number; by: number }[] };
  notes?: string;
}

const schemaPath = fileURLToPath(new URL('../../schemas/song.schema.json', import.meta.url));
const ajv = new Ajv2020({ allErrors: true });
addFormats.default(ajv);
const validate = ajv.compile<Sidecar>(JSON.parse(readFileSync(schemaPath, 'utf8')));

export function parseSidecar(text: string, label: string): Sidecar {
  const data: unknown = parse(text);
  if (!validate(data)) {
    const errors = (validate.errors ?? []).map((e) => `  ${e.instancePath || '/'} ${e.message}`).join('\n');
    throw new Error(`${label} is invalid:\n${errors}`);
  }
  return data;
}

export function loadSidecar(file: string): Sidecar {
  return parseSidecar(readFileSync(file, 'utf8'), file);
}
