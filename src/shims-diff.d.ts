declare module "diff" {
  export interface ArrayChange<T> {
    value: T[];
    count?: number;
    added?: boolean;
    removed?: boolean;
  }
  export function diffArrays<T>(
    oldArr: T[],
    newArr: T[],
    options?: { comparator?: (left: T, right: T) => boolean }
  ): ArrayChange<T>[];
}
