import { TeacherGateStore, DEFAULT_TEACHER_PASSWORD } from '../teacherGate';
import { createMemoryBackend } from '../../storage/fileBackend';

describe('TeacherGateStore', () => {
  it('aceita a palavra-passe inicial e rejeita outra', async () => {
    const gate = new TeacherGateStore(createMemoryBackend());
    expect(await gate.matches(DEFAULT_TEACHER_PASSWORD)).toBe(true);
    expect(await gate.matches('outra')).toBe(false);
    expect((await gate.load()).passwordRequired).toBe(true);
  });

  it('grava uma palavra-passe nova e pode dispensá-la temporariamente', async () => {
    const gate = new TeacherGateStore(createMemoryBackend());
    await gate.setPassword('aula-teste');
    expect(await gate.matches(DEFAULT_TEACHER_PASSWORD)).toBe(false);
    expect(await gate.matches('aula-teste')).toBe(true);
    await gate.setRequired(false);
    expect((await gate.load()).passwordRequired).toBe(false);
    expect(await gate.matches('aula-teste')).toBe(true);
    await gate.setRequired(true);
    expect((await gate.load()).passwordRequired).toBe(true);
  });
});
