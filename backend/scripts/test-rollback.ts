
import { randomUUID } from "node:crypto";
import { mongoClient, db, connectMongoDB } from "../src/db.js";
import { nextId } from "../src/mongoUtils.js";

interface Counter {
    _id: string;
    seq: number;
}

async function main() {
    await connectMongoDB();

    if (db.databaseName !== "MarvelDB_v2") {
        throw new Error("Banco de dados incorreto para o teste.");
    }

    const regioes = db.collection("regiao");
    const counters = db.collection<Counter>("counters");

    const nomeTeste = `TESTE_ROLLBACK_${randomUUID()}`;

    const antes = await regioes.countDocuments();

    const contadorAntes = await counters.findOne({
        _id: "regiao"
    });

    if (!contadorAntes) {
        throw new Error("Contador de regiao nao encontrado.");
    }

    let idGerado: number | undefined;
    let insercaoConfirmada = false;
    let erroEsperado = false;

    const session = mongoClient.startSession();

    console.log("\n=== ESTADO INICIAL ===");
    console.log("Quantidade de regioes:", antes);
    console.log("Contador:", contadorAntes.seq);

    try {
        await session.withTransaction(async () => {

            idGerado = await nextId("regiao", session);

            await regioes.insertOne({
                id: idGerado,
                nome: nomeTeste,
                realidade: "Terra-616",
                tipo: "Cidade",
                urlImagem: "https://www.svgrepo.com/show/508699/landscape-placeholder.svg"
            }, { session });

            const documento = await regioes.findOne(
                { nome: nomeTeste },
                { session }
            );

            if (!documento) {
                throw new Error("Insercao nao confirmada.");
            }

            insercaoConfirmada = true;

            console.log("\n=== DENTRO DA TRANSACAO ===");
            console.log("[OK] ID reservado:", idGerado);
            console.log("[OK] Regiao inserida.");

            throw new Error("ROLLBACK_PROPOSITAL");
        });

    } catch (error) {

        if (
            error instanceof Error &&
            error.message === "ROLLBACK_PROPOSITAL"
        ) {
            erroEsperado = true;
            console.log("\n[OK] Erro proposital capturado.");
        } else {
            throw error;
        }

    } finally {
        await session.endSession();
    }

    const depois = await regioes.countDocuments();

    const documentoDepois = await regioes.findOne({
        nome: nomeTeste
    });

    const contadorDepois = await counters.findOne({
        _id: "regiao"
    });

    console.log("\n=== APOS O ROLLBACK ===");
    console.log("Quantidade de regioes:", depois);
    console.log("Contador:", contadorDepois?.seq);

    const testes = {
        InsercaoDentroDaTransacao: insercaoConfirmada,
        ErroProposital: erroEsperado,
        DocumentoDesfeito: documentoDepois === null,
        QuantidadePreservada: antes === depois,
        ContadorRestaurado:
            contadorAntes.seq === contadorDepois?.seq
    };

    console.log("\n=== VALIDACAO ===");

    for (const [nome, sucesso] of Object.entries(testes)) {
        console.log(`[${sucesso ? "OK" : "ERRO"}] ${nome}`);
    }

    if (Object.values(testes).every(Boolean)) {
        console.log("\n[OK] Rollback aprovado.");
    } else {
        console.log("\n[ERRO] Rollback reprovado.");
        process.exitCode = 1;
    }
}

main()
    .catch(error => {
        console.error(error);
        process.exitCode = 1;
    })
    .finally(async () => {
        await mongoClient.close();
    });
