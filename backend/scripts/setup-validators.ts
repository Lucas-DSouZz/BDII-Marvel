
import "dotenv/config";
import { MongoClient, type Document } from "mongodb";
import fs from "node:fs/promises";

import {
    TIPOS_ALINHAMENTO,
    TIPOS_EQUIPE,
    TIPOS_INFLUENCIA,
    TIPOS_NIVEL_AMEACA,
    TIPOS_STATUS
} from "../src/enums.js";

interface Constraint {
    schema: string;
    tabela: string;
    nome: string;
    tipo: string;
    definicao: string;
}

const ENUM_RULES: Record<
    string,
    Record<string, readonly string[]>
> = {
    individuo: {
        alinhamento: TIPOS_ALINHAMENTO,
        nivelAmeaca: TIPOS_NIVEL_AMEACA,
        status: TIPOS_STATUS
    },

    evento: {
        nivelAmeaca: TIPOS_NIVEL_AMEACA
    },

    equipe: {
        tipo: TIPOS_EQUIPE
    },

    equipeColigacao: {
        nivelInfluencia: TIPOS_INFLUENCIA
    }
};

function toCamelCase(value: string): string {
    return value.replace(/_([a-z])/g, (_, letter) =>
        letter.toUpperCase()
    );
}

async function setupValidators() {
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

    const client = new MongoClient(uri);
    const apply = process.argv.includes("--apply");

    try {
        await client.connect();

        const db = client.db(databaseName);

        const tables = [
            ...new Set(
                constraints.map(item => item.tabela)
            )
        ].sort();

        const validators: {
            collectionName: string;
            validator: Document;
        }[] = [];

        const results = [];

        let totalErrors = 0;
        let totalNotNull = 0;
        let totalChecks = 0;
        let totalEnums = 0;

        for (const table of tables) {
            const collectionName = toCamelCase(table);

            const collection = db.collection(collectionName);

            const tableConstraints = constraints.filter(
                item => item.tabela === table
            );

            const required: string[] = [];
            const rules: Document[] = [];

            // NOT NULL

            for (const constraint of tableConstraints) {
                if (
                    constraint.tipo === "n" ||
                    constraint.tipo === "NOT NULL"
                ) {
                    const match = constraint.definicao.match(
                        /^NOT NULL\s+(\w+)$/
                    );

                    if (!match) {
                        throw new Error(
                            `NOT NULL não reconhecido: ${constraint.nome}`
                        );
                    }

                    required.push(toCamelCase(match[1]!));
                    totalNotNull++;
                }
            }

            const properties: Document = {};

            for (const field of required) {
                properties[field] = {
                    not: { bsonType: "null" }
                };
            }

            // ENUM

            const enumFields = ENUM_RULES[collectionName] ?? {};

            for (const [field, values] of Object.entries(enumFields)) {

                const isRequired = required.includes(field);

                properties[field] = {
                    ...properties[field],

                    bsonType: isRequired
                        ? "string"
                        : ["string", "null"],

                    enum: isRequired
                        ? [...values]
                        : [...values, null]
                };

                totalEnums++;
            }

            if (
                required.length > 0 ||
                Object.keys(properties).length > 0
            ) {
                rules.push({
                    $jsonSchema: {
                        bsonType: "object",
                        required,
                        properties
                    }
                });
            }

            // CHECK

            const checkConstraints = tableConstraints.filter(
                item => item.tipo === "CHECK"
            );

            for (const constraint of checkConstraints) {
                if (
                    table === "declara_guerra" &&
                    constraint.nome ===
                        "check_coligacoes_diferentes"
                ) {
                    rules.push({
                        $expr: {
                            $ne: [
                                "$idColigacao1",
                                "$idColigacao2"
                            ]
                        }
                    });

                    totalChecks++;
                } else {
                    throw new Error(
                        `CHECK não implementado: ${constraint.nome}`
                    );
                }
            }

            const validator: Document = {
                $and: rules
            };

            // Validar documentos existentes

            const invalid = await collection.countDocuments({
                $nor: [validator]
            });

            if (invalid > 0) {
                totalErrors++;

                const invalidDocuments = await collection
                    .find({ $nor: [validator] })
                    .limit(5)
                    .toArray();

                console.log(
                    `\nDocumentos inválidos em ${collectionName}:`
                );

                console.dir(invalidDocuments, {
                    depth: null
                });
            }

            results.push({
                colecao: collectionName,
                obrigatorios: required.length,
                checks: checkConstraints.length,
                enums: Object.keys(enumFields).length,
                invalidos: invalid,
                status: invalid === 0 ? "OK" : "ERRO"
            });

            validators.push({
                collectionName,
                validator
            });
        }

        console.table(results);

        console.log(
            "\nColeções analisadas:",
            validators.length
        );

        console.log(
            "Restrições NOT NULL:",
            totalNotNull
        );

        console.log(
            "Restrições CHECK:",
            totalChecks
        );

        console.log(
            "Restrições ENUM:",
            totalEnums
        );

        console.log(
            "Coleções com erros:",
            totalErrors
        );

        if (totalErrors > 0) {
            throw new Error(
                "Existem documentos inválidos. Nenhum validator foi aplicado."
            );
        }

        if (!apply) {
            console.log("\nSimulação concluída.");
            console.log("Nenhum validator foi aplicado.");
            return;
        }

        for (const item of validators) {
            await db.command({
                collMod: item.collectionName,
                validator: item.validator,
                validationLevel: "strict",
                validationAction: "error"
            });

            console.log(
                `[OK] Validator aplicado: ${item.collectionName}`
            );
        }

        console.log(
            "\nValidators configurados com sucesso!"
        );

    } finally {
        await client.close();
    }
}

setupValidators().catch(error => {
    console.error("Erro:", error.message);
    process.exitCode = 1;
});
