export type Membership = {
  family_id: string;
  role: "titular" | "membro";
  display_name: string | null;
  families: { name: string } | null;
};

export type Me = {
  id: string;
  email: string;
  families: Membership[];
};

export type StockGroup = {
  id: string;
  name: string;
  sort_order: number;
};

export type StockItem = {
  id: string;
  family_id: string;
  name: string;
  unit: string;
  min_quantity: number;
  ideal_quantity: number;
  current_quantity: number;
  group_id: string | null;
  stock_groups: StockGroup | null;
  created_at: string;
  updated_at: string;
};

export type ShoppingListItem = {
  stock_item_id: string;
  family_id: string;
  name: string;
  unit: string;
  min_quantity: number;
  ideal_quantity: number;
  current_quantity: number;
  suggested_quantity: number;
  group_id: string | null;
  group_name: string | null;
  group_sort_order: number | null;
};

export type PurchaseSummary = {
  id: string;
  purchase_date: string;
  type: "reposicao" | "avulsa";
  total_value: number | null;
  value_status: "pendente" | "definido";
  rateio_status: "pendente" | "fechado";
  finalized_at: string | null;
  notes: string | null;
  /** Opcional porque uma compra guardada no aparelho antes desta versao chega sem o campo */
  payment_method?: string | null;
  created_at: string;
  purchase_items: { count: number }[];
  fiscal_notes?: Embutido<Pick<FiscalNote, "id" | "model" | "status" | "issuer_name">>;
};

/**
 * Relacao um para um embutida pelo PostgREST. Ele devolve objeto quando reconhece a chave unica e
 * lista nos demais casos, entao quem le usa umSo() em vez de confiar no formato.
 */
export type Embutido<T> = T | T[] | null;

export function umSo<T>(valor: Embutido<T> | undefined): T | null {
  if (!valor) return null;
  return Array.isArray(valor) ? (valor[0] ?? null) : valor;
}

/** Nota fiscal informada na compra, pela chave de acesso ou so pelo numero */
export type FiscalNote = {
  id: string;
  /** Nulo quando a pessoa informou so o numero */
  access_key: string | null;
  /** 65 para NFCe, o cupom do mercado, e 55 para NFe. Nulo sem a chave */
  model: 55 | 65 | null;
  /** importada quando os itens vieram da SEFAZ pelo QR Code; so_chave e so_numero dizem o que foi informado */
  status: "importada" | "so_chave" | "so_numero";
  uf_code: number | null;
  series: number | null;
  number: number | null;
  issuer_name: string | null;
  issuer_cnpj: string | null;
  /** Os campos abaixo so vem preenchidos na nota lida pelo QR Code */
  issuer_address: string | null;
  issued_at: string | null;
  total_value: number | null;
  discount_value: number | null;
  items_count: number | null;
  payments: FiscalNotePayment[];
  authorization_protocol: string | null;
  consultation_url: string | null;
  created_at: string;
};

export type FiscalNotePayment = { method: string; value: number };

export type PurchaseItem = {
  id: string;
  stock_item_id: string | null;
  item_name: string;
  quantity: number;
  unit_price: number | null;
  /** Os tres campos abaixo so existem em itens lidos da nota fiscal */
  unit?: string | null;
  total_price?: number | null;
  product_code?: string | null;
  /**
   * Quanto 1 unidade da nota vale no estoque, so nos itens ligados pela conferencia da nota. Os
   * opcionais deste tipo chegam ausentes numa compra guardada no aparelho antes desta versao
   */
  stock_factor?: number | null;
  /** Item da nota que a familia decidiu nao controlar no estoque */
  stock_ignored?: boolean;
  /**
   * Quanto o item somou de fato no estoque, na unidade do estoque, ou no carrinho aberto quanto vai
   * somar ao finalizar. Nulo quando nunca somou
   */
  stock_added?: number | null;
  group_id: string | null;
  stock_groups: StockGroup | null;
  stock_items: {
    name?: string;
    unit: string;
    ideal_quantity: number;
    current_quantity: number;
    stock_groups: StockGroup | null;
  } | null;
};

/** Destino sugerido para o item da nota. O que vem de vinculo aprendido e certo; o pelo nome e palpite */
export type SugestaoDeVinculo =
  | { origem: "vinculo"; acao: "ligar"; stockItemId: string; factor: number }
  | { origem: "vinculo"; acao: "ignorar" }
  | { origem: "nome"; acao: "ligar"; stockItemId: string; factor: 1 };

export type ItemDaConferencia = {
  id: string;
  itemName: string;
  quantity: number;
  unit: string | null;
  unitPrice: number | null;
  totalPrice: number | null;
  productCode: string | null;
  situacao: "pendente" | "ligado" | "ignorado";
  stockItemId: string | null;
  stockItemName: string | null;
  stockFactor: number | null;
  /** So nos itens pendentes */
  sugestao: SugestaoDeVinculo | null;
};

export type ItemDoEstoqueResumido = { id: string; name: string; unit: string; groupId: string | null };

/** Itens de uma nota importada com o destino de cada um no estoque */
export type ConferenciaDaNota = {
  noteId: string;
  purchaseId: string;
  issuerName: string | null;
  itens: ItemDaConferencia[];
  estoque: ItemDoEstoqueResumido[];
};

export type ResultadoDaImportacao = {
  purchaseId: string;
  /** Nulo quando a nota entrou so pela chave */
  noteId: string | null;
  status: "importada" | "so_chave";
  itens: number;
  totalValue: number | null;
  /** Quantos itens entraram no estoque pelo vinculo aprendido e quantos ainda pedem conferencia */
  vinculos: { automaticos: number; pendentes: number } | null;
};

export type PurchaseSplit = {
  id: string;
  person_id: string;
  amount: number;
  people: { name: string } | null;
};

/** Cada vez que o valor de uma compra foi informado ou corrigido */
export type PurchaseValueChange = {
  id: string;
  /** Nulo quando foi o primeiro valor informado, e nao uma correcao */
  old_value: number | null;
  new_value: number | null;
  changed_by_name: string | null;
  changed_at: string;
};

/** O que uma correcao do titular fez num item do estoque. O aplicado difere do pedido quando o desconto pararia abaixo de zero */
export type AjusteDoEstoque = {
  stock_item_id: string;
  name: string;
  unit: string;
  requested: number;
  applied: number;
};

/** Como o item estava antes ou ficou depois de uma correcao */
export type RetratoDoItem = {
  item_name: string;
  quantity: number;
  unit: string | null;
  unit_price: number | null;
  total_price: number | null;
  stock_item_id: string | null;
};

export type TipoDeCorrecao = "item_corrigido" | "item_removido" | "item_adicionado" | "nota_removida" | "compra_excluida" | "data_corrigida";

/** Cada correcao que o titular fez numa compra finalizada */
export type PurchaseCorrection = {
  id: string;
  kind: TipoDeCorrecao;
  /** O retrato muda com o tipo. Item nas correcoes de item, data e nota nas demais */
  before: (Partial<RetratoDoItem> & { purchase_date?: string; issuer_name?: string | null; items?: RetratoDoItem[] }) | null;
  after: (Partial<RetratoDoItem> & { purchase_date?: string }) | null;
  stock_change: AjusteDoEstoque[] | null;
  corrected_by_name: string | null;
  corrected_at: string;
};

export type PurchaseDetail = Omit<PurchaseSummary, "purchase_items" | "fiscal_notes"> & {
  family_id: string;
  purchase_items: PurchaseItem[];
  purchase_splits: PurchaseSplit[];
  // Opcionais porque uma compra guardada no aparelho antes desta versao chega sem os campos
  purchase_value_changes?: PurchaseValueChange[];
  purchase_corrections?: PurchaseCorrection[];
  fiscal_notes?: Embutido<FiscalNote>;
};

export type FamilyMember = {
  id: string;
  invited_email: string;
  display_name: string | null;
  role: "titular" | "membro";
  status: "convidado" | "ativo";
  invited_at: string;
  joined_at: string | null;
};

export type FuelType = "alcool" | "gasolina";

export type FuelFill = {
  id: string;
  created_by: string;
  /** Nome de quem lancou, para mostrar na lista quando os registros sao compartilhados */
  author_name: string | null;
  fill_date: string;
  fuel_type: FuelType;
  value: number;
  station_name: string | null;
  created_at: string;
};

/** Abastecimentos visiveis para quem pediu, junto com a configuracao de compartilhamento */
export type FuelResponse = {
  shared: boolean;
  isTitular: boolean;
  userId: string;
  userName: string | null;
  fills: FuelFill[];
};

/** Item como veio na nota, sem o que so existe na compra. Serve a compra e a manutencao */
export type ItemDaNota = Pick<
  PurchaseItem,
  "id" | "item_name" | "quantity" | "unit" | "unit_price" | "total_price" | "product_code"
>;

export type Vehicle = {
  id: string;
  brand: string;
  model: string;
  color: string;
  model_year: number;
  purchase_year: number;
  /** Falso quando arquivado */
  active: boolean;
  /** Nulo quando a conta de quem cadastrou foi apagada */
  created_by: string | null;
  author_name: string | null;
  has_maintenances: boolean;
};

/** Veiculos visiveis para quem pediu, junto com a configuracao de compartilhamento */
export type VehiclesResponse = {
  shared: boolean;
  isTitular: boolean;
  userId: string;
  userName: string | null;
  oldestMaintenanceYear: number | null;
  vehicles: Vehicle[];
};

export type Maintenance = {
  id: string;
  maintenance_date: string;
  value: number;
  created_by: string | null;
  author_name: string | null;
  vehicle: Pick<Vehicle, "id" | "brand" | "model" | "color" | "model_year" | "active">;
  /** Na ordem em que a pessoa escreveu */
  services: string[];
  fiscal_note: Pick<FiscalNote, "id" | "model" | "status" | "number" | "issuer_name" | "total_value"> | null;
};

export type MaintenancesResponse = { shared: boolean; userId: string; maintenances: Maintenance[] };

export type MaintenanceDetail = Omit<Maintenance, "fiscal_note"> & {
  fiscal_note: (FiscalNote & { has_html: boolean; items: ItemDaNota[] }) | null;
};

/** Nome de servico ja usado, do mais usado para o menos */
export type MaintenanceService = { name: string; name_key: string; uses: number };

/** Nota lida para a pessoa conferir antes de salvar a manutencao */
export type PreviaDaNota = {
  status: FiscalNote["status"];
  accessKey: string | null;
  model: FiscalNote["model"];
  number: number | null;
  series: number | null;
  issuerName: string | null;
  date: string | null;
  totalValue: number | null;
  items: { name: string; quantity: number; unit: string | null; unitPrice: number | null; totalPrice: number | null }[];
  podeRegistrarSoChave: boolean;
};

export type Person = {
  id: string;
  name: string;
  linked_member_id: string | null;
  created_at: string;
};

/** Um item da cesta, com o preco por unidade do estoque nas duas janelas comparadas */
export type ItemDaInflacao = {
  stockItemId: string;
  nome: string;
  unidade: string;
  precoAntes: number;
  precoAgora: number;
  /** Quanto entrou no estoque na janela recente, o peso do item na cesta */
  quantidade: number;
  /** Quanto a quantidade recente custou a mais, ou a menos quando negativa, em reais */
  diferenca: number;
  /** Fracao, 0.1 e 10% */
  percentual: number;
  lojaAntes: string | null;
  lojaAgora: string | null;
  dataAntes: string;
  dataAgora: string;
};

export type InflacaoDaCasa = {
  meses: 3 | 6 | 12;
  /** Falso com menos produtos que o minimo, quando o total nao vem */
  suficiente: boolean;
  produtos: number;
  minimo: number;
  total: { antes: number; agora: number; diferenca: number; percentual: number } | null;
  /** Do que mais subiu em reais para o que mais caiu */
  itens: ItemDaInflacao[];
};
