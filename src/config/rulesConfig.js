export const RULES_SCHEMA = {
  billiards: {
    label: "Billar 8",
    sections: [
      {
        id: "basic",
        title: "Básicas",
        rules: [
          {
            key: "assignOnFirstPocket",
            label: "Asignación de grupo al meter la primera bola",
            type: "checkbox",
            defaultNormal: true,
            defaultHardcore: true,
          },
          {
            key: "scratchFoul",
            label: "Falta si cae la bola blanca",
            type: "checkbox",
            defaultNormal: true,
            defaultHardcore: true,
          },
          {
            key: "earlyEightLoss",
            label: "Perder si metes la Bola 8 antes de tiempo",
            type: "checkbox",
            defaultNormal: true,
            defaultHardcore: true,
          },
          {
            key: "noHitEightFirst",
            label: "Falta al tocar la Bola 8 primero",
            type: "checkbox",
            defaultNormal: true,
            defaultHardcore: true,
          },
        ],
      },
      {
        id: "fouls",
        title: "Faltas de turno",
        rules: [
          {
            key: "noHitOpponentFirst",
            label: "Falta al no tocar primero bola de tu grupo",
            type: "checkbox",
            defaultNormal: true,
            defaultHardcore: true,
          },
          {
            key: "noHitAnyBall",
            label: "Falta si no tocas ninguna bola",
            type: "checkbox",
            defaultNormal: false,
            defaultHardcore: true,
          },
          {
            key: "railAfterContact",
            label: "Alguna bola debe tocar banda tras impacto",
            type: "checkbox",
            defaultNormal: false,
            defaultHardcore: true,
          },
          {
            key: "pocketOpponentFoul",
            label: "Falta si metes una bola rival",
            type: "checkbox",
            defaultNormal: false,
            defaultHardcore: true,
          },
        ],
      },
      {
        id: "pro",
        title: "Pro / Hardcore y Físicas",
        rules: [
          {
            key: "callPocketEight",
            label: "Tronera opuesta obligatoria para la Bola 8",
            type: "checkbox",
            defaultNormal: false,
            defaultHardcore: true,
          },
          {
            key: "ballInHandFree",
            label: "Bola en mano libre tras falta (clic en mesa)",
            type: "checkbox",
            defaultNormal: false,
            defaultHardcore: true,
          },
          {
            key: "jumpShot",
            label: "Salto de bola (tecla J o inclinar taco W/S)",
            type: "checkbox",
            defaultNormal: false,
            defaultHardcore: true,
          },
          {
            key: "englishSpin",
            label: "Efecto / rebote lateral en la blanca (teclas Q / E)",
            type: "checkbox",
            defaultNormal: false,
            defaultHardcore: true,
          },
          {
            key: "doubleTurnOnScratch",
            label: "Doble turno para el rival si metes la blanca",
            type: "checkbox",
            defaultNormal: false,
            defaultHardcore: true,
          },
        ],
      },
    ],
  },

  cuppong: {
    label: "Cup Pong",
    sections: [
      {
        id: "classic",
        title: "Clásicas",
        rules: [
          {
            key: "autoRerack",
            label: "Re-rack automático al quedar 3 vasos",
            type: "checkbox",
            defaultNormal: true,
            defaultHardcore: true,
          },
        ],
      },
      {
        id: "hardcore",
        title: "Hardcore",
        rules: [
          {
            key: "bounceDouble",
            label: "Tiro con bote vale doble (elimina 2 vasos)",
            type: "checkbox",
            defaultNormal: false,
            defaultHardcore: true,
          },
          {
            key: "heatingUp",
            label: "Racha (Heating Up: 2 seguidos / On Fire: 3)",
            type: "checkbox",
            defaultNormal: false,
            defaultHardcore: true,
          },
          {
            key: "noBackElbow",
            label: "Sin codo atrás (zona de lanzamiento estricta)",
            type: "checkbox",
            defaultNormal: false,
            defaultHardcore: true,
          },
        ],
      },
    ],
  },

  airhockey: {
    label: "Air Hockey",
    sections: [
      {
        id: "format",
        title: "Formato",
        rules: [
          {
            key: "targetScore",
            label: "Goles para ganar",
            type: "points",
            options: [3, 5, 7],
            defaultNormal: 5,
            defaultHardcore: 7,
          },
        ],
      },
      {
        id: "hardcore",
        title: "Hardcore",
        rules: [
          {
            key: "fastSpeed",
            label: "Velocidad rápida de disco",
            type: "checkbox",
            defaultNormal: false,
            defaultHardcore: true,
          },
          {
            key: "suddenDeath",
            label: "Muerte súbita en empate final",
            type: "checkbox",
            defaultNormal: false,
            defaultHardcore: true,
          },
        ],
      },
    ],
  },

  pingpong: {
    label: "Ping-Pong",
    sections: [
      {
        id: "format",
        title: "Formato",
        rules: [
          {
            key: "targetScore",
            label: "Puntos para ganar",
            type: "points",
            options: [3, 5, 7],
            defaultNormal: 5,
            defaultHardcore: 7,
          },
        ],
      },
      {
        id: "hardcore",
        title: "Hardcore",
        rules: [
          {
            key: "fastSpeed",
            label: "Velocidad rápida de peloteo",
            type: "checkbox",
            defaultNormal: false,
            defaultHardcore: true,
          },
          {
            key: "suddenDeath",
            label: "Muerte súbita (punto de oro)",
            type: "checkbox",
            defaultNormal: false,
            defaultHardcore: true,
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
        defaults[rule.key] = rule.defaultNormal;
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
      activeRules[rule.key] = preset === "hardcore" ? rule.defaultHardcore : rule.defaultNormal;
    });
  });
}

export function detectPresetForGame(activeRules, gameId) {
  const gameCfg = RULES_SCHEMA[gameId];
  if (!gameCfg) return "normal";

  let matchesNormal = true;
  let matchesHardcore = true;

  gameCfg.sections.forEach((sec) => {
    sec.rules.forEach((rule) => {
      const val = activeRules[rule.key];
      if (val !== rule.defaultNormal) matchesNormal = false;
      if (val !== rule.defaultHardcore) matchesHardcore = false;
    });
  });

  if (matchesNormal) return "normal";
  if (matchesHardcore) return "hardcore";
  return "custom";
}
