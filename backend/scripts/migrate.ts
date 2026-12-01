
import "dotenv/config";
import { MongoClient } from "mongodb";
import fs from "node:fs/promises";
import path from "node:path";

const uri = process.env.MONGODB_URI;
const databaseName = process.env.MONGODB_DB;

const jsonFolder = path.resolve("MarvelDB-json");

function toCamelCase(value: string): string {
    return value.replace(/_([a-z])/g, (_, letter) =>
        letter.toUpperCase()
    );
}

function convertDocument(
    document: Record<string, unknown>
): Record<string, unknown> {
    const result: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(document)) {
        const newKey = toCamelCase(key);

        if (
            key.startsWith("data_") &&
            typeof value === "string" &&
            /^\d{4}-\d{2}-\d{2}$/.test(value)
        ) {
            const date = new Date(value + "T00:00:00.000Z");

            if (Number.isNaN(date.getTime())) {
                throw new Error(`Data inválida: ${value}`);
            }

            result[newKey] = date;
        } else {
            result[newKey] = value;
        }
    }

    return result;
}

async function migrate() {
    if (!uri) {
        throw new Error("MONGODB_URI não definida.");
    }

    if (databaseName !== "MarvelDB_v2") {
        throw new Error(
            "Por segurança, a migração exige MONGODB_DB=MarvelDB_v2"
        );
    }

    const client = new MongoClient(uri);

    try {
        const files = (await fs.readdir(jsonFolder))
            .filter(file => file.endsWith(".json"))
            .sort();

        const collections = [];
        let total = 0;

        for (const file of files) {
            const content = await fs.readFile(
                path.join(jsonFolder, file),
                "utf-8"
            );

            const original = JSON.parse(content);

            if (!Array.isArray(original)) {
                throw new Error(`Formato inválido: ${file}`);
            }

            const documents = original.map(convertDocument);

            const name = toCamelCase(
                file.replace(/\.json$/, "")
            );

            collections.push({ name, documents });
            total += documents.length;
        }

        if (collections.length !== 25 || total !== 1010) {
            throw new Error(
                `Dados inesperados: ${collections.length} coleções, ${total} registros.`
            );
        }

        console.log("Arquivos validados:");
        console.log(`Coleções: ${collections.length}`);
        console.log(`Documentos: ${total}`);

        console.table(
            collections.map(collection => ({
                colecao: collection.name,
                documentos: collection.documents.length
            }))
        );

        if (!process.argv.includes("--apply")) {
            console.log("\nSimulação concluída.");
            console.log("Nenhum dado foi alterado.");
            return;
        }

        await client.connect();

        const db = client.db(databaseName);

        const existing = await db.listCollections().toArray();

        if (existing.length > 0) {
            throw new Error(
                "O banco de destino já possui coleções. Migração interrompida por segurança."
            );
        }

        console.log(`\nImportando para ${databaseName}...\n`);

        for (const { name, documents } of collections) {
            const collection = db.collection(name);

            await collection.createIndex(
                { id: 1 },
                { unique: true }
            );

            if (documents.length > 0) {
                await collection.insertMany(documents);
            }

            console.log(
                `[OK] ${name}: ${documents.length} documentos`
            );
        }

        console.log("\nMigração concluída!");

    } finally {
        await client.close();
    }
}

migrate().catch(error => {
    console.error("Erro na migração:", error);
    process.exitCode = 1;
});
