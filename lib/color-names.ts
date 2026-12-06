/** Chuta o tom da bolinha de cor a partir do nome em português (null = não conheço). */
const HEX: Record<string, string> = {
  "azul claro": "#9ec9ee",
  "azul escuro": "#1f3a68",
  "azul marinho": "#1f2f57",
  "azul bebe": "#bcdcf5",
  "verde claro": "#a8dba8",
  "verde escuro": "#245c3a",
  "verde agua": "#9fdcd0",
  "rosa claro": "#f9c9d8",
  "rosa escuro": "#d6477a",
  "off white": "#f6f1e7",
  azul: "#3b82d6",
  rosa: "#f48fb1",
  verde: "#4caf6a",
  amarelo: "#f6cf3f",
  vermelho: "#d93a3a",
  laranja: "#f28c28",
  roxo: "#7e57c2",
  lilas: "#c3a6e0",
  branco: "#ffffff",
  preto: "#222222",
  cinza: "#9e9e9e",
  bege: "#e3d3b5",
  marrom: "#7b5136",
  caramelo: "#b9793f",
  mostarda: "#d6a22b",
  terracota: "#c4654a",
  vinho: "#7a2238",
  turquesa: "#30bfc4",
  salmao: "#f69b85",
  coral: "#f4735e",
  nude: "#e8c4a8",
  creme: "#f3e9cf",
  dourado: "#c9a54a",
  prata: "#c0c4c8",
};

export function guessColorHex(name: string | null | undefined): string | null {
  const key = (name ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[-\s]+/g, " ")
    .trim();
  if (!key) return null;
  return HEX[key] ?? HEX[key.split(" ")[0]] ?? null;
}
