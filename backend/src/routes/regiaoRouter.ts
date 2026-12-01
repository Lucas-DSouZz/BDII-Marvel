import { escapeRegex } from "../utils.js";
import { nextId } from "../mongoUtils.js";

import { Router } from "express";

import {
    type Document,
    type Sort
} from "mongodb";

import { getString } from "../utils.js";
import { db, mongoClient } from "../db.js";

const router = Router();





// ========================================
// LISTAGEM DE REGIÕES
// ========================================

router.get("/", async (req, res) => {
    try {
        const direcao =
            getString(req.query.direcao) ?? "ASC";

        const ordenarPor =
            getString(req.query.ordenarPor) ?? "nome";

        const realidade =
            getString(req.query.realidade);

        const tipo = getString(req.query.tipo);
        const q = getString(req.query.q);

        const sortColumns: Record<string, string> = {
            nome: "nome",
            qnt_individuo: "qnt_individuo",
            qnt_evento: "qnt_evento",
            realidade: "realidade",
            tipo: "tipo"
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

        const filter: Document = {};

        if (q) {
            filter.nome = {
                $regex: escapeRegex(q),
                $options: "i"
            };
        }

        if (realidade) {
            filter.realidade = realidade;
        }

        if (tipo) {
            filter.tipo = tipo;
        }

        const sortColumn = sortColumns[ordenarPor]!;

        const direction: 1 | -1 =
            direcao === "ASC" ? 1 : -1;

        const sort: Sort = {
            campoNulo: 1,
            [sortColumn]: direction,
            id: 1
        };

        const collection = db.collection("regiao");

        const total = await collection
            .countDocuments(filter);

        const results = await collection.aggregate([
            {
                $match: filter
            },
            {
                $lookup: {
                    from: "individuoRegiao",
                    localField: "id",
                    foreignField: "idRegiao",
                    as: "individuos"
                }
            },
            {
                $lookup: {
                    from: "eventoRegiao",
                    localField: "id",
                    foreignField: "idRegiao",
                    as: "eventos"
                }
            },
            {
                $addFields: {
                    qnt_individuo: {
                        $size: "$individuos"
                    },
                    qnt_evento: {
                        $size: "$eventos"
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
                                            `$${sortColumn}`,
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
                    realidade: 1,
                    tipo: 1,

                    url_imagem: {
                        $ifNull: ["$urlImagem", null]
                    },

                    qnt_individuo: {
                        $toString: "$qnt_individuo"
                    },

                    qnt_evento: {
                        $toString: "$qnt_evento"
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
// CADASTRO DE REGIÕES
// ========================================

router.post("/", async (req, res) => {
    const {
        nome,
        realidade,
        tipo,
        url_imagem,
        eventos,
        individuos
    } = req.body ?? {};

    if (
        typeof nome !== "string" ||
        !nome.trim() ||
        typeof realidade !== "string" ||
        !realidade.trim() ||
        typeof tipo !== "string" ||
        !tipo.trim()
    ) {
        return res.status(400).json({
            message: "Missing required fields."
        });
    }

    if (
        url_imagem != null &&
        typeof url_imagem !== "string"
    ) {
        return res.status(400).json({
            message: "Invalid image URL."
        });
    }

    if (
        !Array.isArray(eventos) ||
        !Array.isArray(individuos)
    ) {
        return res.status(400).json({
            message: "Invalid relationship data."
        });
    }

    if (
        eventos.some(e =>
            !e ||
            !Number.isSafeInteger(e.id) ||
            e.id <= 0
        ) ||
        individuos.some(i =>
            !i ||
            !Number.isSafeInteger(i.id) ||
            i.id <= 0
        )
    ) {
        return res.status(400).json({
            message: "Invalid relationship IDs."
        });
    }

    const idsEventos = eventos.map(e => e.id);
    const idsIndividuos = individuos.map(i => i.id);

    if (
        new Set(idsEventos).size !==
            idsEventos.length ||

        new Set(idsIndividuos).size !==
            idsIndividuos.length
    ) {
        return res.status(400).json({
            message: "Duplicate relationships."
        });
    }

    const session = mongoClient.startSession();

    try {
        let idRegiao = 0;

        await session.withTransaction(async () => {

            // Validar eventos referenciados.
            const eventosEncontrados = await db
                .collection("evento")
                .countDocuments(
                    {
                        id: { $in: idsEventos }
                    },
                    { session }
                );

            if (
                eventosEncontrados !==
                idsEventos.length
            ) {
                throw new Error(
                    "INVALID_EVENT_REFERENCE"
                );
            }

            // Validar indivíduos referenciados.
            const individuosEncontrados = await db
                .collection("individuo")
                .countDocuments(
                    {
                        id: { $in: idsIndividuos }
                    },
                    { session }
                );

            if (
                individuosEncontrados !==
                idsIndividuos.length
            ) {
                throw new Error(
                    "INVALID_INDIVIDUAL_REFERENCE"
                );
            }

            idRegiao = await nextId(
                "regiao",
                session
            );

            // Cadastrar região.
            await db.collection("regiao").insertOne(
                {
                    id: idRegiao,
                    nome: nome.trim(),
                    realidade: realidade.trim(),
                    tipo: tipo.trim(),

                    urlImagem:
                        url_imagem ||
                        "https://www.svgrepo.com/show/508699/landscape-placeholder.svg"
                },
                { session }
            );

            // Cadastrar vínculos com eventos.
            if (eventos.length > 0) {
                const firstId = await nextId(
                    "eventoRegiao",
                    session, eventos.length
                );

                await db
                    .collection("eventoRegiao")
                    .insertMany(
                        eventos.map((e, index) => ({
                            id: firstId + index,
                            idEvento: e.id,
                            idRegiao
                        })),
                        { session }
                    );
            }

            // Cadastrar vínculos com indivíduos.
            if (individuos.length > 0) {
                const firstId = await nextId(
                    "individuoRegiao",
                    session, individuos.length
                );

                await db
                    .collection("individuoRegiao")
                    .insertMany(
                        individuos.map((i, index) => ({
                            id: firstId + index,
                            idIndividuo: i.id,
                            idRegiao
                        })),
                        { session }
                    );
            }
        });

        return res.status(201).json({
            id: idRegiao,
            message: "Team created."
        });

    } catch (error) {
        console.error(error);

        if (
            error instanceof Error &&
            error.message ===
                "INVALID_EVENT_REFERENCE"
        ) {
            return res.status(400).json({
                message: "Referenced event does not exist."
            });
        }

        if (
            error instanceof Error &&
            error.message ===
                "INVALID_INDIVIDUAL_REFERENCE"
        ) {
            return res.status(400).json({
                message: "Referenced individual does not exist."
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
// FILTROS DE REGIÕES
// ========================================

router.get("/filtros", async (_req, res) => {
    try {
        const collection = db.collection("regiao");

        const [realidades, tipos] = await Promise.all([
            collection.distinct("realidade", {
                realidade: { $ne: null }
            }),

            collection.distinct("tipo", {
                tipo: { $ne: null }
            })
        ]);

        return res.json({
            realidades: realidades
                .filter(value => typeof value === "string")
                .sort((a, b) =>
                    a.localeCompare(b, "pt-BR")
                ),

            tipos: tipos
                .filter(value => typeof value === "string")
                .sort((a, b) =>
                    a.localeCompare(b, "pt-BR")
                )
        });

    } catch (error) {
        console.error("Error:", error);

        return res.status(500).json({
            message: "Unable to query."
        });
    }
});

// ========================================
// DETALHES DA REGIÃO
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

        const regiao = await db
            .collection("regiao")
            .findOne(
                { id },
                {
                    projection: {
                        _id: 0
                    }
                }
            );

        if (!regiao) {
            return res.status(404).json({
                error: "Not found"
            });
        }

        // Indivíduos relacionados à região.
        const individuos = await db
            .collection("individuoRegiao")
            .aggregate([
                {
                    $match: {
                        idRegiao: id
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
                        nome: "$individuo.nome",
                        realidade: "$individuo.realidade",

                        nivel_ameaca:
                            "$individuo.nivelAmeaca",

                        alinhamento:
                            "$individuo.alinhamento",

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

        // Eventos relacionados à região.
        const eventos = await db
            .collection("eventoRegiao")
            .aggregate([
                {
                    $match: {
                        idRegiao: id
                    }
                },
                {
                    $lookup: {
                        from: "evento",
                        localField: "idEvento",
                        foreignField: "id",
                        as: "evento"
                    }
                },
                {
                    $unwind: "$evento"
                },
                {
                    $project: {
                        _id: 0,
                        id: "$evento.id",
                        nome: "$evento.nome",

                        nivel_ameaca: {
                            $ifNull: [
                                "$evento.nivelAmeaca",
                                null
                            ]
                        },

                        data_inicio: {
                            $ifNull: [
                                "$evento.dataInicio",
                                null
                            ]
                        },

                        data_fim: {
                            $ifNull: [
                                "$evento.dataFim",
                                null
                            ]
                        }
                    }
                },
                {
                    $sort: { nome: 1 }
                }
            ]).toArray();

        return res.json({
            regiao: {
                id: regiao.id,
                nome: regiao.nome,
                realidade: regiao.realidade,
                tipo: regiao.tipo,
                url_imagem: regiao.urlImagem ?? null
            },
            individuos,
            eventos
        });

    } catch (error) {
        console.error("Error:", error);

        return res.status(500).json({
            message: "Unable to query."
        });
    }
});

export default router;
