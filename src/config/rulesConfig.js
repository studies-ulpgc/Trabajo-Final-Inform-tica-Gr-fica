export const RULES_SCHEMA = {
  billiards: {
    label: "Billar 8",
    sections: [
      {
        id: "basic",
        title: "Reglas Básicas",
        rules: [
          {
            key: "billarFreeBall",
            label: "Bola en mano libre tras falta (clic en mesa)",
            type: "checkbox",
            default: false,
          },
          {
            key: "billarJumpShot",
            label: "Salto de bola (tecla J para Jump Shot)",
            type: "checkbox",
            default: false,
          },
        ],
      },
      {
        id: "hardcore",
        title: "Reglas Hardcore / Pro",
        rules: [
          {
            key: "billarCallEightPocket",
            label: "Tronera obligatoria para la Bola 8 (opuesta a la última metida)",
            type: "checkbox",
            default: false,
          },
        ],
      },
    ],
  },

  airhockey: {
    label: "Air Hockey",
    sections: [
      {
        id: "basic",
        title: "Reglas Básicas",
        rules: [
          {
            key: "winScore",
            label: "Puntos para ganar",
            type: "points",
            options: [3, 5, 7],
            default: 5,
            hardcoreValue: 7,
          },
        ],
      },
    ],
  },

  cuppong: {
    label: "Cup Pong",
    sections: [
      {
        id: "basic",
        title: "Reglas Básicas",
        rules: [
          {
            key: "cupAutoRerack",
            label: "Re-rack automático al quedar 3 vasos",
            type: "checkbox",
            default: false,
          },
          {
            key: "cupBounceDouble",
            label: "Tiro con bote vale doble (elimina 2 vasos)",
            type: "checkbox",
            default: false,
          },
        ],
      },
      {
        id: "hardcore",
        title: "Reglas Hardcore / Pro",
        rules: [
          {
            key: "cupHeatingUp",
            label: "Racha (Heating Up: 2 seguidos / On Fire: 3)",
            type: "checkbox",
            default: false,
          },
        ],
      },
    ],
  },

  pingpong: {
    label: "Ping-Pong",
    sections: [
      {
        id: "basic",
        title: "Reglas Básicas",
        rules: [
          {
            key: "winScore",
            label: "Puntos para ganar",
            type: "points",
            options: [3, 5, 7],
            default: 5,
            hardcoreValue: 7,
          },
        ],
      },
    ],
  },
};

export function createDefaultActiveRules() {
  const defaults = {};
  Object.values(RULES_SCHEMA).forEach((gameCfg) => {
    gameCfg.sections.forEach((sec) => {
      sec.rules.forEach((rule) => {
        defaults[rule.key] = rule.default;
      });
    });
  });
  return defaults;
}

export function applyPresetToGameRules(activeRules, gameId, preset) {
  const gameCfg = RULES_SCHEMA[gameId];
  if (!gameCfg) return;

  gameCfg.sections.forEach((sec) => {
    sec.rules.forEach((rule) => {
      if (rule.type === "checkbox") {
        activeRules[rule.key] = preset === "hardcore" ? true : !!rule.default;
      } else if (rule.type === "points") {
        activeRules[rule.key] = preset === "hardcore" ? (rule.hardcoreValue ?? 7) : rule.default;
      }
    });
  });
}
