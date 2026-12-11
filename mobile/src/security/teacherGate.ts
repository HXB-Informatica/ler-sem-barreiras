import { sha256Utf8 } from '../core/sha256';
import type { FileBackend } from '../storage/fileBackend';

/** Palavra-passe inicial, enquanto o tablet não tiver outra gravada. */
export const DEFAULT_TEACHER_PASSWORD = 'LerSemBarreiras';

const PATH = 'teacher-gate.json';

export type TeacherGate = {
  passwordRequired: boolean;
  passwordSha256: string;
};

export function defaultTeacherGate(): TeacherGate {
  return {
    passwordRequired: true,
    passwordSha256: sha256Utf8(DEFAULT_TEACHER_PASSWORD),
  };
}

export class TeacherGateStore {
  constructor(private readonly files: FileBackend) {}

  async load(): Promise<TeacherGate> {
    const raw = await this.files.readText(PATH);
    if (!raw) {
      return defaultTeacherGate();
    }
    try {
      const parsed = JSON.parse(raw) as Partial<TeacherGate>;
      if (typeof parsed.passwordSha256 !== 'string' || parsed.passwordSha256.length < 32) {
        return defaultTeacherGate();
      }
      return {
        passwordRequired: parsed.passwordRequired !== false,
        passwordSha256: parsed.passwordSha256,
      };
    } catch {
      return defaultTeacherGate();
    }
  }

  async matches(password: string): Promise<boolean> {
    const gate = await this.load();
    return sha256Utf8(password) === gate.passwordSha256;
  }

  async setPassword(next: string): Promise<void> {
    const trimmed = next.trim();
    if (trimmed.length < 4) {
      throw new Error('A palavra-passe tem de ter pelo menos 4 caracteres.');
    }
    const current = await this.load();
    await this.write({ ...current, passwordSha256: sha256Utf8(trimmed) });
  }

  async setRequired(passwordRequired: boolean): Promise<void> {
    const current = await this.load();
    await this.write({ ...current, passwordRequired });
  }

  private async write(gate: TeacherGate): Promise<void> {
    await this.files.writeText(PATH, `${JSON.stringify(gate, null, 2)}\n`);
  }
}
