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
// LISTAGEM DE EQUIPAMENTOS
// ========================================

router.get("/", async (req, res) => {
    try {
        const direcao =
            getString(req.query.direcao) ?? "ASC";

        const ordenarPor =
            getString(req.query.ordenarPor) ?? "nome";

        const q = getString(req.query.q);
        const tipo = getString(req.query.tipo);

        const sortColumns: Record<string, string> = {
            nome: "nome",
            origem: "origem",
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

        const rawLimit = getString(req.query.limit);
        const rawOffset = getString(req.query.offset);

        const limit = rawLimit === undefined
            ? 20
            : Number(rawLimit);

        const offset = rawOffset === undefined
            ? 0
            : Number(rawOffset);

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

        const collection = db.collection("equipamento");

        const total = await collection
            .countDocuments(filter);

        const results = await collection.aggregate([
            {
                $match: filter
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
                    origem: {
                        $ifNull: ["$origem", null]
                    },
                    tipo: {
                        $ifNull: ["$tipo", null]
                    },
                    url_imagem: {
                        $ifNull: ["$urlImagem", null]
                    }
                }
            }
        ]).toArray();

        const hasMore = results.length > limit;

        const items = results.slice(0, limit);

        return res.json({
            items,
            total,
            limit,
            offset,
            hasMore
        });

    } catch (error) {
        console.error("Error: ", error);

        return res.status(500).json({
            message: "Unable to query."
        });
    }
});

// ========================================
// CADASTRO DE EQUIPAMENTOS
// ========================================

router.post("/", async (req, res) => {
    const {
        nome,
        tipo,
        origem,
        descricao,
        url_imagem,
        usuarios,
        habilidades
    } = req.body ?? {};

    if (
        typeof nome !== "string" ||
        !nome.trim()
    ) {
        return res.status(400).json({
            message: "Missing required fields."
        });
    }

    if (
        typeof tipo !== "string" ||
        typeof origem !== "string" ||
        typeof descricao !== "string"
    ) {
        return res.status(400).json({
            message: "Invalid equipment data."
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
        !Array.isArray(usuarios) ||
        !Array.isArray(habilidades)
    ) {
        return res.status(400).json({
            message: "Invalid relationship data."
        });
    }

    if (
        usuarios.some(u =>
            !u ||
            !Number.isSafeInteger(u.id) ||
            u.id <= 0
        ) ||
        habilidades.some(h =>
            !h ||
            !Number.isSafeInteger(h.id) ||
            h.id <= 0
        )
    ) {
        return res.status(400).json({
            message: "Invalid relationship IDs."
        });
    }

    const idsUsuarios = usuarios.map(u => u.id);

    const idsHabilidades = habilidades.map(h => h.id);

    if (
        new Set(idsUsuarios).size !== idsUsuarios.length ||
        new Set(idsHabilidades).size !== idsHabilidades.length
    ) {
        return res.status(400).json({
            message: "Duplicate relationships."
        });
    }

    const session = mongoClient.startSession();

    try {
        let idEquipamento = 0;

        await session.withTransaction(async () => {

            // Validar indivíduos referenciados.
            const usuariosEncontrados = await db
                .collection("individuo")
                .countDocuments(
                    {
                        id: { $in: idsUsuarios }
                    },
                    { session }
                );

            if (
                usuariosEncontrados !== idsUsuarios.length
            ) {
                throw new Error(
                    "INVALID_USER_REFERENCE"
                );
            }

            // Validar habilidades referenciadas.
            const habilidadesEncontradas = await db
                .collection("habilidade")
                .countDocuments(
                    {
                        id: { $in: idsHabilidades }
                    },
                    { session }
                );

            if (
                habilidadesEncontradas !==
                idsHabilidades.length
            ) {
                throw new Error(
                    "INVALID_SKILL_REFERENCE"
                );
            }

            idEquipamento = await nextId(
                "equipamento",
                session
            );

            // Inserir equipamento.
            await db.collection("equipamento").insertOne(
                {
                    id: idEquipamento,
                    nome: nome.trim(),
                    tipo: tipo.trim(),
                    origem: origem.trim(),
                    descricao: descricao.trim(),
                    urlImagem:
                        url_imagem ||
                        "https://www.svgrepo.com/show/508699/landscape-placeholder.svg"
                },
                { session }
            );

            // Inserir relacionamentos com indivíduos.
            if (usuarios.length > 0) {
                const firstId = await nextId(
                    "individuoEquipamento",
                    session, usuarios.length
                );

                await db
                    .collection("individuoEquipamento")
                    .insertMany(
                        usuarios.map((u, index) => ({
                            id: firstId + index,
                            idIndividuo: u.id,
                            idEquipamento
                        })),
                        { session }
                    );
            }

            // Inserir dependências de habilidades.
            if (habilidades.length > 0) {
                const firstId = await nextId(
                    "dependenciaEquipamento",
                    session, habilidades.length
                );

                await db
                    .collection("dependenciaEquipamento")
                    .insertMany(
                        habilidades.map((h, index) => ({
                            id: firstId + index,
                            idHabilidade: h.id,
                            idEquipamento
                        })),
                        { session }
                    );
            }
        });

        return res.status(201).json({
            id: idEquipamento,
            message: "Equipment created."
        });

    } catch (error) {
        console.error(error);

        if (
            error instanceof Error &&
            error.message === "INVALID_USER_REFERENCE"
        ) {
            return res.status(400).json({
                message: "Referenced individual does not exist."
            });
        }

        if (
            error instanceof Error &&
            error.message === "INVALID_SKILL_REFERENCE"
        ) {
            return res.status(400).json({
                message: "Referenced skill does not exist."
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
// FILTROS DE EQUIPAMENTOS
// ========================================

router.get("/filtros", async (_req, res) => {
    try {
        const tipos = await db
            .collection("equipamento")
            .distinct("tipo", {
                tipo: { $ne: null }
            });

        const tiposOrdenados = tipos
            .filter(tipo => typeof tipo === "string")
            .sort((a, b) => a.localeCompare(b, "pt-BR"));

        return res.json({
            tipos: tiposOrdenados
        });

    } catch (error) {
        console.error("Error: ", error);

        return res.status(500).json({
            message: "Unable to query."
        });
    }
});

// ========================================
// DETALHES DO EQUIPAMENTO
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

        const equipamento = await db
            .collection("equipamento")
            .findOne(
                { id },
                {
                    projection: {
                        _id: 0
                    }
                }
            );

        if (!equipamento) {
            return res.status(404).json({
                error: "Not found."
            });
        }

        // Habilidades dependentes do equipamento.
        const dependentes = await db
            .collection("dependenciaEquipamento")
            .aggregate([
                {
                    $match: {
                        idEquipamento: id
                    }
                },
                {
                    $lookup: {
                        from: "habilidade",
                        localField: "idHabilidade",
                        foreignField: "id",
                        as: "habilidade"
                    }
                },
                {
                    $unwind: "$habilidade"
                },
                {
                    $project: {
                        _id: 0,
                        id: "$habilidade.id",
                        nome: "$habilidade.nome",
                        descricao: {
                            $ifNull: [
                                "$habilidade.descricao",
                                null
                            ]
                        }
                    }
                }
            ]).toArray();

        // Indivíduos que possuem o equipamento.
        const donos = await db
            .collection("individuoEquipamento")
            .aggregate([
                {
                    $match: {
                        idEquipamento: id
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
                        alinhamento: "$individuo.alinhamento",
                        status: "$individuo.status",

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
                }
            ]).toArray();

        return res.json({
            equipamento: {
                id: equipamento.id,
                nome: equipamento.nome,
                tipo: equipamento.tipo ?? null,
                origem: equipamento.origem ?? null,
                descricao: equipamento.descricao ?? null,
                url_imagem: equipamento.urlImagem ?? null
            },
            dependentes,
            donos
        });

    } catch (error) {
        console.error("Error: ", error);

        return res.status(500).json({
            message: "Unable to query."
        });
    }
});

export default router;
