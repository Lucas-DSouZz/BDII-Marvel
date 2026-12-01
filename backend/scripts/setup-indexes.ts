
import "dotenv/config";
import { MongoClient } from "mongodb";
import fs from "node:fs/promises";

interface Constraint {
    schema: string;
    tabela: string;
    nome: string;
    tipo: string;
    definicao: string;
}

function toCamelCase(value: string): string {
    return value.replace(/_([a-z])/g, (_, letter) =>
        letter.toUpperCase()
    );
}

async function setupIndexes() {
    const uri = process.env.MONGODB_URI;
    const databaseName = process.env.MONGODB_DB;

    if (!uri) {
        throw new Error("MONGODB_URI não definida.");
    }

    if (databaseName !== "MarvelDB_v2") {
        throw new Error("Banco de destino incorreto.");
    }

    const constraints: Constraint[] = JSON.parse(
        await fs.readFile(
            "scripts/postgresql-constraints.json",
            "utf-8"
        )
    );

    const uniqueConstraints = constraints.filter(
        constraint => constraint.tipo === "UNIQUE"
    );

    const client = new MongoClient(uri);
    const apply = process.argv.includes("--apply");

    try {
        await client.connect();

        const db = client.db(databaseName);
        const indexes = [];
        let errors = 0;

        for (const constraint of uniqueConstraints) {
            const match = constraint.definicao.match(
                /^UNIQUE \(([^)]+)\)$/
            );

            if (!match) {
                throw new Error(
                    `Restrição não reconhecida: ${constraint.nome}`
                );
            }

            const fields = match[1]!
                .split(",")
                .map(field => toCamelCase(field.trim()));

            const collectionName = toCamelCase(
                constraint.tabela
            );

            const collection = db.collection(collectionName);

            const index: Record<string, 1> = {};
            const groupId: Record<string, string> = {};

            for (const field of fields) {
                index[field] = 1;
                groupId[field] = `$${field}`;
            }

            const missing = await collection.countDocuments({
                $or: fields.map(field => ({
                    [field]: null
                }))
            });

            const duplicates = await collection.aggregate([
                {
                    $group: {
                        _id: groupId,
                        count: { $sum: 1 }
                    }
                },
                {
                    $match: {
                        count: { $gt: 1 }
                    }
                }
            ]).toArray();

            const valid =
                duplicates.length === 0 && missing === 0;

            if (!valid) {
                errors++;
                console.error(
                    `Inconsistência: ${collectionName}`,
                    { duplicates, missing }
                );
            }

            indexes.push({
                collectionName,
                name: constraint.nome,
                index,
                fields,
                duplicates: duplicates.length,
                missing,
                valid
            });
        }

        console.table(
            indexes.map(item => ({
                colecao: item.collectionName,
                campos: item.fields.join(", "),
                duplicidades: item.duplicates,
                ausentes: item.missing,
                status: item.valid ? "OK" : "ERRO"
            }))
        );

        console.log(
            "\nRestrições UNIQUE encontradas:",
            indexes.length
        );

        console.log("Restrições com erros:", errors);

        if (errors > 0) {
            throw new Error(
                "Existem inconsistências. Nenhum índice foi criado."
            );
        }

        if (!apply) {
            console.log("\nSimulação concluída.");
            console.log("Nenhum índice foi criado.");
            return;
        }

        for (const item of indexes) {
            await db.collection(item.collectionName)
                .createIndex(item.index, {
                    unique: true,
                    name: item.name
                });

            console.log(
                `[OK] ${item.collectionName}: ${item.name}`
            );
        }

        console.log("\nÍndices criados com sucesso!");

    } finally {
        await client.close();
    }
}

setupIndexes().catch(error => {
    console.error("Erro:", error.message);
    process.exitCode = 1;
});
