-- Corrige a soma do estoque ao finalizar uma compra com o mesmo item em mais de uma linha.
--
-- O trigger fazia o update de stock_items direto com from purchase_items. Quando duas linhas do
-- carrinho apontam para o mesmo item do estoque, o Postgres aplica so uma delas ao destino, e a
-- outra quantidade se perde sem erro. A tela evita repetir o item, mas a API aceita, e a fila
-- offline de dois aparelhos pode montar o mesmo carrinho com o produto duas vezes. Somar por item
-- do estoque antes do update deixa uma linha por destino, com o total certo.

create or replace function private.apply_purchase_stock_increment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update stock_items si
    set current_quantity = si.current_quantity + entrada.quantidade
    from (
      select stock_item_id, sum(quantity) as quantidade
      from purchase_items
      where purchase_id = new.id
        and stock_item_id is not null
      group by stock_item_id
    ) entrada
    where si.id = entrada.stock_item_id;
  return new;
end;
$$;
