// Error con mensaje pensado para el usuario y su código HTTP (400 = algo que el usuario puede corregir)
export class ErrorUsuario extends Error {
  constructor(msg, status = 400) { super(msg); this.status = status; }
}
