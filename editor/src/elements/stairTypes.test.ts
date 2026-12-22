import { describe, expect, it } from 'vitest';

describe('stair types', () => {
  it('double return is offered only to a stair that has it', async () => {
    const { stairModule } = await import('./stair.tsx');
    const types = (attrs: Record<string, string>) => stairModule.propertyFields.find(f => f.key === 'stair_type')!.optionsFor!(attrs, 'en').map(o => o.value);
    expect(types({ stair_type: 'straight' })).not.toContain('double_return');
    expect(types({ stair_type: 'double_return' })).toContain('double_return');
  });
});
