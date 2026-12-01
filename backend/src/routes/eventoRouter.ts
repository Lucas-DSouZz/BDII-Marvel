import { escapeRegex, validOptionalDate } from "../utils.js";
import { validateReferences, insertRelationships } from "../mongoUtils.js";
import { nextId } from "../mongoUtils.js";

import { Router } from "express";

import {
    type Document,
    type Sort
} from "mongodb";

import { getString, isValidDate } from "../utils.js";
import { db, mongoClient } from "../db.js";
import { TIPOS_NIVEL_AMEACA } from "../enums.js";

const router = Router();











// ========================================
// LISTAGEM DE EVENTOS
// ========================================

router.get("/", async (req, res) => {
    try {
        const direcao =
            getString(req.query.direcao) ?? "ASC";

        const fimDe = getString(req.query.fimDe);
        const fimAte = getString(req.query.fimAte);

        const inicioDe =
            getString(req.query.inicioDe);

        const inicioAte =
            getString(req.query.inicioAte);

        const nivelAmeaca =
            getString(req.query.nivelAmeaca);

        const ordenarPor =
            getString(req.query.ordenarPor) ?? "nome";

        const q = getString(req.query.q);

        const sortColumns: Record<string, string> = {
            fim: "dataFim",
            inicio: "dataInicio",
            nivel_ameaca: "nivelAmeacaOrdem",
            nome: "nome",
            qnt_individuo: "qnt_individuo"
        };

        if (
            !Object.hasOwn(sortColumns, ordenarPor) ||
            !["ASC", "DESC"].includes(direcao)
        ) {
            return res.status(400).json({
                message: "Invalid sorting parameters."
            });
        }

        const limit = Number(
            getString(req.query.limit) ?? 20
        );

        const offset = Number(
            getString(req.query.offset) ?? 0
        );

        if (
            !Number.isInteger(limit) ||
            !Number.isInteger(offset) ||
            limit < 1 ||
            limit > 100 ||
            offset < 0
        ) {
            return res.status(400).json({
                message: "Invalid pagination parameters."
            });
        }

        if (
            (inicioDe && !isValidDate(inicioDe)) ||
            (inicioAte && !isValidDate(inicioAte)) ||
            (
                inicioDe &&
                inicioAte &&
                inicioDe > inicioAte
            )
        ) {
            return res.status(400).json({
                message: "Invalid starting date parameters."
            });
        }

        if (
            (fimDe && !isValidDate(fimDe)) ||
            (fimAte && !isValidDate(fimAte)) ||
            (
                fimDe &&
                fimAte &&
                fimDe > fimAte
            )
        ) {
            return res.status(400).json({
                message: "Invalid ending date parameters."
            });
        }

        if (
            nivelAmeaca &&
            !TIPOS_NIVEL_AMEACA.some(
                nivel => nivel === nivelAmeaca
            )
        ) {
            return res.status(400).json({
                message: "Invalid threat level."
            });
        }

        const filter: Document = {};

        if (q) {
            filter.nome = {
                $regex: escapeRegex(q),
                $options: "i"
            };
        }

        if (nivelAmeaca) {
            filter.nivelAmeaca = nivelAmeaca;
        }

        if (inicioDe || inicioAte) {
            filter.dataInicio = {};

            if (inicioDe) {
                filter.dataInicio.$gte =
                    new Date(inicioDe);
            }

            if (inicioAte) {
                filter.dataInicio.$lte =
                    new Date(inicioAte);
            }
        }

        if (fimDe || fimAte) {
            filter.dataFim = {};

            if (fimDe) {
                filter.dataFim.$gte =
                    new Date(fimDe);
            }

            if (fimAte) {
                filter.dataFim.$lte =
                    new Date(fimAte);
            }
        }

        const sortColumn = sortColumns[ordenarPor]!;

        const direction: 1 | -1 =
            direcao === "ASC" ? 1 : -1;

        const sort: Sort = {
            campoNulo: 1,
            [sortColumn]: direction,
            id: 1
        };

        const collection = db.collection("evento");

        const total = await collection
            .countDocuments(filter);

        const results = await collection.aggregate([
            {
                $match: filter
            },
            {
                $lookup: {
                    from: "individuoEvento",
                    localField: "id",
                    foreignField: "idEvento",
                    as: "participantes"
                }
            },
            {
                $addFields: {
                    qnt_individuo: {
                        $size: "$participantes"
                    },

                    nivelAmeacaOrdem: {
                        $indexOfArray: [
                            [...TIPOS_NIVEL_AMEACA],
                            "$nivelAmeaca"
                        ]
                    }
                }
            },
            {
                $addFields: {
                    campoNulo: {
                        $cond: [
                            {
                                $eq: [
                                    {
                                        $ifNull: [
                                            ordenarPor === "nivel_ameaca"
                                                ? "$nivelAmeaca"
                                                : `$${sortColumn}`,
                                            null
                                        ]
                                    },
                                    null
                                ]
                            },
                            1,
                            0
                        ]
                    }
                }
            },
            {
                $sort: sort
            },
            {
                $skip: offset
            },
            {
                $limit: limit + 1
            },
            {
                $project: {
                    _id: 0,
                    id: 1,
                    nome: 1,

                    nivel_ameaca: "$nivelAmeaca",

                    qnt_individuo: {
                        $toString: "$qnt_individuo"
                    }
                }
            }
        ]).toArray();

        return res.json({
            items: results.slice(0, limit),
            total,
            limit,
            offset,
            hasMore: results.length > limit
        });

    } catch (error) {
        console.error("Error:", error);

        return res.status(500).json({
            message: "Unable to query."
        });
    }
});

// ========================================
// CADASTRO DE EVENTOS
// ========================================

router.post("/", async (req, res) => {
    const {
        nome,
        nivel_ameaca,
        descricao,
        data_inicio,
        data_fim,
        regioes,
        individuos,
        guerra,
        hasGuerra
    } = req.body ?? {};

    if (
        typeof nome !== "string" ||
        !nome.trim() ||
        typeof descricao !== "string" ||
        !descricao.trim()
    ) {
        return res.status(400).json({
            message: "Missing required fields."
        });
    }

    if (
        !TIPOS_NIVEL_AMEACA.some(
            nivel => nivel === nivel_ameaca
        )
    ) {
        return res.status(400).json({
            message: "Invalid threat level."
        });
    }

    if (
        !validOptionalDate(data_inicio) ||
        !validOptionalDate(data_fim)
    ) {
        return res.status(400).json({
            message: "Invalid date parameters."
        });
    }

    if (
        !Array.isArray(regioes) ||
        !Array.isArray(individuos)
    ) {
        return res.status(400).json({
            message: "Invalid relationship data."
        });
    }

    if (
        regioes.some(r =>
            !r ||
            !Number.isSafeInteger(r.id) ||
            r.id <= 0
        )
    ) {
        return res.status(400).json({
            message: "Invalid region."
        });
    }

    for (const i of individuos) {
        if (
            !i ||
            !Number.isSafeInteger(i.id) ||
            i.id <= 0 ||
            typeof i.papel !== "string" ||
            !i.papel.trim() ||
            typeof i.resultado_individual !== "string" ||
            !i.resultado_individual.trim()
        ) {
            return res.status(400).json({
                message: "Invalid member."
            });
        }
    }

    const idsRegioes = regioes.map(r => r.id);
    const idsIndividuos = individuos.map(i => i.id);

    if (
        new Set(idsRegioes).size !== idsRegioes.length ||
        new Set(idsIndividuos).size !== idsIndividuos.length
    ) {
        return res.status(400).json({
            message: "Duplicate relationships."
        });
    }

    if (
        hasGuerra != null &&
        typeof hasGuerra !== "boolean"
    ) {
        return res.status(400).json({
            message: "Invalid war flag."
        });
    }

    // Validar informações da guerra, caso exista.
    if (hasGuerra) {
        if (
            !guerra ||
            !Number.isSafeInteger(guerra.id1) ||
            !Number.isSafeInteger(guerra.id2) ||
            guerra.id1 <= 0 ||
            guerra.id2 <= 0 ||
            guerra.id1 === guerra.id2 ||
            typeof guerra.nome !== "string" ||
            !guerra.nome.trim() ||
            typeof guerra.motivo !== "string"
        ) {
            return res.status(400).json({
                message: "Invalid war data."
            });
        }
    }

    const session = mongoClient.startSession();

    try {
        let idEvento = 0;

        await session.withTransaction(async () => {

            // Validar regiões existentes.
            await validateReferences(
                "regiao",
                idsRegioes,
                session
            );

            // Validar indivíduos existentes.
            await validateReferences(
                "individuo",
                idsIndividuos,
                session
            );

            // Validar coligações envolvidas na guerra.
            if (hasGuerra) {
                await validateReferences(
                    "coligacao",
                    [guerra.id1, guerra.id2],
                    session
                );
            }

            idEvento = await nextId(
                "evento",
                session
            );

            // Cadastrar evento.
            await db.collection("evento").insertOne(
                {
                    id: idEvento,
                    nome: nome.trim(),
                    nivelAmeaca: nivel_ameaca,
                    descricao: descricao.trim(),

                    dataInicio: data_inicio
                        ? new Date(data_inicio)
                        : null,

                    dataFim: data_fim
                        ? new Date(data_fim)
                        : null
                },
                { session }
            );

            // Cadastrar regiões vinculadas.
            await insertRelationships(
                "eventoRegiao",
                regioes.map(r => ({
                    idEvento,
                    idRegiao: r.id
                })),
                session
            );

            // Cadastrar participantes.
            await insertRelationships(
                "individuoEvento",
                individuos.map(i => ({
                    idEvento,
                    idIndividuo: i.id,
                    papel: i.papel,
                    resultadoIndividual:
                        i.resultado_individual
                })),
                session
            );

            // Cadastrar declaração e guerra.
            if (hasGuerra) {
                const idDeclaracao = await nextId(
                    "declaraGuerra",
                    session
                );

                await db
                    .collection("declaraGuerra")
                    .insertOne(
                        {
                            id: idDeclaracao,
                            idColigacao1: guerra.id1,
                            idColigacao2: guerra.id2,
                            motivo: guerra.motivo
                        },
                        { session }
                    );

                const idGuerra = await nextId(
                    "guerra",
                    session
                );

                await db.collection("guerra").insertOne(
                    {
                        id: idGuerra,
                        nome: guerra.nome,
                        idDeclaracao,
                        idEventoCorrespondente: idEvento
                    },
                    { session }
                );
            }
        });

        return res.status(201).json({
            id: idEvento,
            message: "Team created."
        });

    } catch (error) {
        console.error(error);

        if (
            error instanceof Error &&
            error.message.startsWith(
                "INVALID_REFERENCE:"
            )
        ) {
            return res.status(400).json({
                message: "Referenced record does not exist."
            });
        }

        if (
            (error as { code?: number }).code === 11000
        ) {
            return res.status(409).json({
                message: "Duplicate record. Please retry."
            });
        }

        return res.status(500).json({
            message: "Unable to create."
        });

    } finally {
        await session.endSession();
    }
});

// ========================================
// FILTROS DE EVENTOS
// ========================================

router.get("/filtros", (_req, res) => {
    return res.json({
        niveis: [...TIPOS_NIVEL_AMEACA]
    });
});

// ========================================
// DETALHES DO EVENTO
// ========================================

router.get("/:id", async (req, res) => {
    try {
        const id = Number(req.params.id);

        if (
            !Number.isSafeInteger(id) ||
            id <= 0
        ) {
            return res.status(400).json({
                message: "Invalid ID."
            });
        }

        const evento = await db
            .collection("evento")
            .findOne(
                { id },
                {
                    projection: {
                        _id: 0
                    }
                }
            );

        if (!evento) {
            return res.status(404).json({
                error: "Not found"
            });
        }

        // Regiões relacionadas ao evento.
        const regioes = await db
            .collection("eventoRegiao")
            .aggregate([
                {
                    $match: {
                        idEvento: id
                    }
                },
                {
                    $lookup: {
                        from: "regiao",
                        localField: "idRegiao",
                        foreignField: "id",
                        as: "regiao"
                    }
                },
                {
                    $unwind: "$regiao"
                },
                {
                    $project: {
                        _id: 0,
                        id: "$regiao.id",
                        nome: "$regiao.nome",
                        realidade: "$regiao.realidade",
                        tipo: "$regiao.tipo",

                        url_imagem: {
                            $ifNull: [
                                "$regiao.urlImagem",
                                null
                            ]
                        }
                    }
                },
                {
                    $sort: { nome: 1 }
                }
            ]).toArray();

        // Participantes do evento.
        const participantes = await db
            .collection("individuoEvento")
            .aggregate([
                {
                    $match: {
                        idEvento: id
                    }
                },
                {
                    $lookup: {
                        from: "individuo",
                        localField: "idIndividuo",
                        foreignField: "id",
                        as: "individuo"
                    }
                },
                {
                    $unwind: "$individuo"
                },
                {
                    $lookup: {
                        from: "codinome",

                        let: {
                            individuoId: "$idIndividuo"
                        },

                        pipeline: [
                            {
                                $match: {
                                    dataFim: null,

                                    $expr: {
                                        $eq: [
                                            "$idIndividuo",
                                            "$$individuoId"
                                        ]
                                    }
                                }
                            },
                            {
                                $addFields: {
                                    dataInicioNula: {
                                        $cond: [
                                            {
                                                $eq: [
                                                    {
                                                        $ifNull: [
                                                            "$dataInicio",
                                                            null
                                                        ]
                                                    },
                                                    null
                                                ]
                                            },
                                            1,
                                            0
                                        ]
                                    }
                                }
                            },
                            {
                                $sort: {
                                    dataInicioNula: 1,
                                    dataInicio: -1,
                                    id: -1
                                }
                            },
                            {
                                $limit: 1
                            },
                            {
                                $project: {
                                    _id: 0,
                                    codinome: 1
                                }
                            }
                        ],

                        as: "codinomes"
                    }
                },
                {
                    $project: {
                        _id: 0,
                        id: "$individuo.id",
                        papel: 1,

                        resultado_individual:
                            "$resultadoIndividual",

                        nome: "$individuo.nome",
                        realidade: "$individuo.realidade",
                        alinhamento: "$individuo.alinhamento",

                        url_imagem: {
                            $ifNull: [
                                "$individuo.urlImagem",
                                null
                            ]
                        },

                        codinome: {
                            $ifNull: [
                                {
                                    $arrayElemAt: [
                                        "$codinomes.codinome",
                                        0
                                    ]
                                },
                                null
                            ]
                        }
                    }
                },
                {
                    $sort: { nome: 1 }
                }
            ]).toArray();

        // Guerra associada ao evento.
        const guerra = await db
            .collection("guerra")
            .aggregate([
                {
                    $match: {
                        idEventoCorrespondente: id
                    }
                },
                {
                    $lookup: {
                        from: "declaraGuerra",
                        localField: "idDeclaracao",
                        foreignField: "id",
                        as: "declaracao"
                    }
                },
                {
                    $unwind: "$declaracao"
                },
                {
                    $lookup: {
                        from: "coligacao",
                        localField: "declaracao.idColigacao1",
                        foreignField: "id",
                        as: "coligacao1"
                    }
                },
                {
                    $unwind: "$coligacao1"
                },
                {
                    $lookup: {
                        from: "coligacao",
                        localField: "declaracao.idColigacao2",
                        foreignField: "id",
                        as: "coligacao2"
                    }
                },
                {
                    $unwind: "$coligacao2"
                },
                {
                    $project: {
                        _id: 0,
                        nome: 1,
                        motivo: "$declaracao.motivo",

                        id_coligacao1:
                            "$coligacao1.id",

                        nome_coligacao1:
                            "$coligacao1.nome",

                        id_coligacao2:
                            "$coligacao2.id",

                        nome_coligacao2:
                            "$coligacao2.nome"
                    }
                }
            ]).toArray();

        return res.json({
            evento: {
                id: evento.id,
                nome: evento.nome,
                nivel_ameaca: evento.nivelAmeaca,
                descricao: evento.descricao,
                data_inicio: evento.dataInicio ?? null,
                data_fim: evento.dataFim ?? null
            },
            regioes,
            participantes,
            guerra
        });

    } catch (error) {
        console.error("Error:", error);

        return res.status(500).json({
            message: "Unable to query."
        });
    }
});

export default router;
