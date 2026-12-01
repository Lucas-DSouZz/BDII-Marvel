
export function getString(value: unknown): string | undefined {
    return typeof value === "string" && value.trim()
        ? value.trim()
        : undefined;
}

export function isValidDate(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value))
        return false;

    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));

    return (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day
    );
}

export function escapeRegex(value: string): string {
    return value.replace(
        /[.*+?^${}()|[\]\\]/g,
        "\\$&"
    );
}

export function validOptionalDate(value: unknown): boolean {
    return value == null ||
        value === "" ||
        (
            typeof value === "string" &&
            isValidDate(value)
        );
}

export function parseDate(
    value: string | null | undefined
): Date | null {
    return value ? new Date(value) : null;
}

export function validText(value: unknown): value is string {
    return typeof value === "string" &&
        value.trim().length > 0;
}

export interface Relationship {
    id: number;
}

export function validRelationships(
    values: unknown
): values is Relationship[] {
    return Array.isArray(values) &&
        values.every(item =>
            item &&
            Number.isSafeInteger(item.id) &&
            item.id > 0
        ) &&
        new Set(values.map(item => item.id)).size ===
            values.length;
}
