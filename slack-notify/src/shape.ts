// Reads JSON that people, workflows and scanners write. A report can hold private text, so an
// error names the place and what was expected there, never the value.
import { ShapeError } from '#slack-notify/errors';

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A value together with its place, such as `parts[2].file`. */
export class Shape {
  readonly value: unknown;
  readonly path: string;

  constructor(value: unknown, path: string) {
    this.value = value;
    this.path = path;
  }

  /** The place of `raw` is `path` when it is not JSON. */
  static parse(raw: string, path: string): Shape {
    try {
      return new Shape(JSON.parse(raw), path);
    } catch {
      throw new ShapeError(`${path} is not JSON`);
    }
  }

  fail(problem: string): never {
    throw new ShapeError(`${this.path} ${problem}`);
  }

  #object(): Readonly<Record<string, unknown>> {
    return isObject(this.value) ? this.value : this.fail('is not an object');
  }

  /** Refuses a key that is not in `known`, so a misspelled option is not ignored. */
  only(known: readonly string[]): this {
    const unknown = Object.keys(this.#object()).filter((key) => !known.includes(key));
    return unknown.length === 0
      ? this
      : this.fail(`has unknown keys: ${unknown.map((key) => key.slice(0, 40)).join(', ')}`);
  }

  isObject(): boolean {
    return isObject(this.value);
  }

  isList(): boolean {
    return Array.isArray(this.value);
  }

  isText(): boolean {
    return typeof this.value === 'string';
  }

  /** The value of `key`, or null when it is absent or null. */
  maybe(key: string): Shape | null {
    const object = this.#object();
    const value = Object.hasOwn(object, key) ? object[key] : null;
    return value === undefined || value === null ? null : new Shape(value, `${this.path}.${key}`);
  }

  at(key: string): Shape {
    return this.maybe(key) ?? this.fail(`has no ${key}`);
  }

  entries(): readonly (readonly [string, Shape])[] {
    return Object.entries(this.#object()).map(([key, value]) => [
      key,
      new Shape(value, `${this.path}.${key.slice(0, 40)}`),
    ]);
  }

  items(): readonly Shape[] {
    return Array.isArray(this.value)
      ? this.value.map((value: unknown, index) => new Shape(value, `${this.path}[${index}]`))
      : this.fail('is not a list');
  }

  /** The items of a list of texts, none of them blank. */
  texts(): readonly string[] {
    return this.items().map((item) => item.filled());
  }

  /** Text that may be empty. */
  text(): string {
    return typeof this.value === 'string' ? this.value : this.fail('is not text');
  }

  /** Text that is not blank. */
  filled(): string {
    const text = this.text();
    return text.trim() === '' ? this.fail('is empty') : text;
  }

  number(): number {
    return typeof this.value === 'number' && Number.isFinite(this.value)
      ? this.value
      : this.fail('is not a number');
  }

  /** A whole number from 0. */
  count(): number {
    const { value } = this;
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
      ? value
      : this.fail('is not a whole number from 0');
  }

  flag(): boolean {
    return typeof this.value === 'boolean' ? this.value : this.fail('is not true or false');
  }

  oneOf<const T extends string>(values: readonly T[]): T {
    return (
      values.find((known) => known === this.value) ??
      this.fail(`is not one of ${values.join(', ')}`)
    );
  }
}

/** What `read` makes of a {@link Shape}, or why its value is not the expected one. */
export function attempt<T>(read: () => T): { readonly value: T } | { readonly why: string } {
  try {
    return { value: read() };
  } catch (error) {
    if (error instanceof ShapeError) {
      return { why: error.message };
    }
    throw error;
  }
}
