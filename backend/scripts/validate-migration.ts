import "dotenv/config";
import { MongoClient } from "mongodb";
import fs from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

const uri = process.env.MONGODB_URI;
const databaseName = process.env.MONGODB_DB;
const jsonFolder = path.resolve("MarvelDB-json");

function toCamelCase(value: string): string {
  return value.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
}

function convertDocument(
  document: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(document)) {
    const newKey = toCamelCase(key);

    if (
      key.startsWith("data_") &&
      typeof value === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(value)
    ) {
      result[newKey] = new Date(value + "T00:00:00.000Z");
    } else {
      result[newKey] = value;
    }
  }

  return result;
}

async function validate() {
  if (!uri) {
    throw new Error("MONGODB_URI não definida.");
  }

  if (databaseName !== "MarvelDB_v2") {
    throw new Error("Banco de validação incorreto.");
  }

  const client = new MongoClient(uri);

  try {
    await client.connect();

    const db = client.db(databaseName);

    const files = (await fs.readdir(jsonFolder))
      .filter((file) => file.endsWith(".json"))
      .sort();

    const results = [];
    let totalExpected = 0;
    let totalFound = 0;
    let totalErrors = 0;

    for (const file of files) {
      const name = toCamelCase(file.replace(/\.json$/, ""));

      const original = JSON.parse(
        await fs.readFile(path.join(jsonFolder, file), "utf-8"),
      );

      const expected = original.map(convertDocument);

      const documents = await db
        .collection(name)
        .find({}, { projection: { _id: 0 } })
        .toArray();

      const byId = new Map(documents.map((doc) => [doc.id, doc]));

      let differences = 0;

      for (const document of expected) {
        const found = byId.get(document.id);

        if (!isDeepStrictEqual(document, found)) {
          differences++;
          console.error(`Divergência em ${name}, ID ${document.id}`);
        }
      }

      const expectedIds = new Set(
        expected.map((doc: Record<string, unknown>) => doc.id),
      );

      for (const document of documents) {
        if (!expectedIds.has(document.id)) {
          differences++;
        }
      }

      const valid =
        expected.length === documents.length &&
        differences === 0 &&
        byId.size === documents.length;

      results.push({
        colecao: name,
        esperado: expected.length,
        encontrado: documents.length,
        divergencias: differences,
        status: valid ? "OK" : "ERRO",
      });

      totalExpected += expected.length;
      totalFound += documents.length;

      if (!valid) totalErrors++;
    }

    const actualNames = (
      await db.listCollections({}, { nameOnly: true }).toArray()
    )
      .map((collection) => collection.name)
      .sort();

    const expectedNames = [
      ...files.map((file) => toCamelCase(file.replace(/\.json$/, ""))),
      "counters",
    ].sort();

    const structureValid = isDeepStrictEqual(actualNames, expectedNames);

    console.table(results);

    console.log("\nResumo da validação:");
    console.log(`Colecoes originais esperadas: ${files.length}`);
    console.log(`Colecoes auxiliares esperadas: 1`);
    console.log(`Total de colecoes esperadas: ${expectedNames.length}`);
    console.log(`Coleções encontradas: ${actualNames.length}`);
    console.log(`Documentos esperados: ${totalExpected}`);
    console.log(`Documentos encontrados: ${totalFound}`);
    console.log(`Coleções com erros: ${totalErrors}`);

    if (totalErrors === 0 && structureValid) {
      console.log("\nVALIDAÇÃO CONCLUÍDA COM SUCESSO!");
    } else {
      console.log("\nForam encontradas inconsistências.");
      process.exitCode = 1;
    }
  } finally {
    await client.close();
  }
}

validate().catch((error) => {
  console.error("Erro na validação:", error);
  process.exitCode = 1;
});
