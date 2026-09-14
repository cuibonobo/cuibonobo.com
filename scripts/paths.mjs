import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const STACK_DIR = path.join(ROOT, '.stack');
export const STACK_DB = path.join(STACK_DIR, 'stack.db');
export const STACK_KEY = path.join(STACK_DIR, 'stack.key.json');
