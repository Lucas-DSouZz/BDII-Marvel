
import {
    type ClientSession,
    type Document
} from "mongodb";

import { db } from "./db.js";

interface Counter {
    _id: string;
    seq: number;
}

// Reservar um ou mais IDs atomicamente.
export async function nextId(
    collectionName: string,
    session: ClientSession,
    quantity: number = 1
): Promise<number> {

    if (
        !Number.isSafeInteger(quantity) ||
        quantity < 1
    ) {
        throw new Error("Invalid ID quantity.");
    }

    const counter = await db
        .collection<Counter>("counters")
        .findOneAndUpdate(
            { _id: collectionName },
            { $inc: { seq: quantity } },
            {
                returnDocument: "after",
                includeResultMetadata: false,
                session
            }
        );

    if (!counter) {
        throw new Error(
            `Counter not initialized: ${collectionName}`
        );
    }

    return counter.seq - quantity + 1;
}

// Validar referências entre coleções.
export async function validateReferences(
    collectionName: string,
    ids: number[],
    session: ClientSession
): Promise<void> {

    const uniqueIds = [...new Set(ids)];

    if (uniqueIds.length === 0) return;

    const count = await db
        .collection(collectionName)
        .countDocuments(
            {
                id: { $in: uniqueIds }
            },
            { session }
        );

    if (count !== uniqueIds.length) {
        throw new Error(
            `INVALID_REFERENCE:${collectionName}`
        );
    }
}

// Inserir relacionamentos com IDs reservados.
export async function insertRelationships(
    collectionName: string,
    documents: Document[],
    session: ClientSession
): Promise<void> {

    if (documents.length === 0) return;

    const firstId = await nextId(
        collectionName,
        session,
        documents.length
    );

    await db.collection(collectionName).insertMany(
        documents.map((document, index) => ({
            ...document,
            id: firstId + index
        })),
        { session }
    );
}
