export type AngularType = 'component' | 'directive' | 'pipe';

export function detectAngularType(content: string): AngularType | null {
  if (content.includes('@Component(')) return 'component';
  if (content.includes('@Directive(')) return 'directive';
  if (content.includes('@Pipe(')) return 'pipe';
  return null;
}

export function isAngularFile(content: string): boolean {
  return detectAngularType(content) !== null;
}

export function filterCandidateFiles(files: string[]): string[] {
  return files.filter(f =>
    f.endsWith('.ts') &&
    !f.includes('.spec.') &&
    !f.endsWith('index.ts') &&
    !f.endsWith('public-api.ts') &&
    !f.endsWith('.module.ts')
  );
}
