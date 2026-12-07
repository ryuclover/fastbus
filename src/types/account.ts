export type User = {
  id: string;
  name: string;
  email: string;
  role: "user" | "admin";
  mustChangePassword: boolean;
  /** Conta criada pela extensão do navegador: não tem e-mail nem senha. */
  device?: boolean;
};
