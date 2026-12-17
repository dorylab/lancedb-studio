import { col, lit } from '@lancedb/lancedb';
import { DataType, type Field } from 'apache-arrow';
import type { Filter } from '../../shared/contract';

function literal(field: Field, value: unknown) {
    if (typeof value !== 'string' || value.length > 4096) throw Error('Invalid filter value');
    const { type } = field;
    if (DataType.isBool(type)) {
        if (!/^(true|false)$/i.test(value)) throw Error('Invalid boolean');
        return value.toLowerCase() === 'true';
    }
    if (DataType.isInt(type)) {
        if (!/^[+-]?[0-9]+$/.test(value)) throw Error('Invalid integer');
        const n = BigInt(value);
        if ((type.isSigned ? BigInt.asIntN : BigInt.asUintN)(type.bitWidth, n) !== n) throw Error('Invalid integer');
        if (!Number.isSafeInteger(Number(value))) return lit(value).cast(String(type));
        return Number(value);
    }
    if (DataType.isFloat(type)) {
        if (!value.trim() || !Number.isFinite(Number(value))) throw Error('Invalid number');
        return Number(value);
    }
    return value;
}

function predicate(fields: readonly Field[], filter: Filter) {
    const field = fields.find(({ name }) => name === filter.column);
    if (!field) throw Error('Invalid filter column');
    const column = col(field.name);
    if (filter.op === 'isNull' || filter.op === 'notNull') return column.toSql() + (filter.op === 'isNull' ? ' IS NULL' : ' IS NOT NULL');
    const value = literal(field, filter.value);
    switch (filter.op) {
        case 'eq':
        case 'ne':
        case 'lt':
        case 'gt':
        case 'lte':
        case 'gte':
            return column[filter.op](value).toSql();
        case 'contains':
            if (typeof value !== 'string') throw Error('Expected a text filter');
            return column.contains(value).toSql();
        default:
            throw Error('Invalid filter operator');
    }
}

export function filterSql(fields: readonly Field[], input: unknown) {
    if (input === undefined) return '';
    if (!Array.isArray(input) || input.length > 16) throw Error('Invalid filters');
    let result = '';
    for (const condition of input) {
        if (!condition || (condition.join !== undefined && condition.join !== 'and' && condition.join !== 'or'))
            throw Error('Invalid filter');
        const sql = predicate(fields, condition);
        result = result ? '(' + result + (condition.join === 'or' ? ' OR ' : ' AND ') + sql + ')' : sql;
    }
    return result;
}

export function applyFilters<Q extends { where(predicate: string): unknown }>(query: Q, fields: readonly Field[], input: unknown): Q {
    const sql = filterSql(fields, input);
    if (sql) query.where(sql);
    return query;
}
