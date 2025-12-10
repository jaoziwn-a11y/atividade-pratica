// app.js
const { Pool } = require('pg');
require('dotenv').config();

// Pool (recomendado em vez de conectar/desconectar a cada operação)
const pool = new Pool({
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  database: process.env.DB_NAME
});

// ===========================
// VALIDAÇÕES
// ===========================
function validarCliente(nome, email) {
  const erros = [];
  if (!nome || nome.trim() === '') erros.push('Nome é obrigatório');
  else if (nome.length < 3) erros.push('Nome deve ter pelo menos 3 caracteres');

  if (!email || email.trim() === '') erros.push('Email é obrigatório');
  else if (!email.includes('@')) erros.push('Email inválido');

  return erros;
}

function validarProduto(nome, preco) {
  const erros = [];
  if (!nome || nome.trim() === '') erros.push('Nome é obrigatório');
  if (preco == null || isNaN(preco) || Number(preco) <= 0) erros.push('Preço deve ser maior que zero');
  return erros;
}

// ===========================
// CLIENTES
// ===========================
async function adicionarCliente(nome, email, telefone = '') {
  const erros = validarCliente(nome, email);
  if (erros.length) {
    console.error('❌ Erros de validação:', erros);
    return null;
  }

  const client = await pool.connect();
  try {
    const res = await client.query(
      'INSERT INTO clientes (nome, email, telefone) VALUES ($1, $2, $3) RETURNING *',
      [nome, email, telefone]
    );
    console.log(`✅ Cliente "${nome}" adicionado (ID: ${res.rows[0].id})`);
    return res.rows[0];
  } catch (err) {
    if (err.code === '23505') console.error('❌ Email já cadastrado');
    else console.error('❌ Erro ao adicionar cliente:', err.message);
    return null;
  } finally {
    client.release();
  }
}

async function listarClientes() {
  const client = await pool.connect();
  try {
    const res = await client.query('SELECT id, nome, email, telefone FROM clientes ORDER BY nome');
    return res.rows;
  } catch (err) {
    console.error('❌ Erro ao listar clientes:', err.message);
    return [];
  } finally {
    client.release();
  }
}

async function buscarCliente(termo) {
  if (!termo || termo.trim() === '') return [];
  const q = `%${termo}%`;
  const client = await pool.connect();
  try {
    const res = await client.query(
      `SELECT id, nome, email, telefone
       FROM clientes
       WHERE nome ILIKE $1 OR email ILIKE $1
       ORDER BY nome`,
      [q]
    );
    return res.rows;
  } catch (err) {
    console.error('❌ Erro ao buscar cliente:', err.message);
    return [];
  } finally {
    client.release();
  }
}

async function excluirCliente(clienteId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // verifica se existe
    const r1 = await client.query('SELECT id FROM clientes WHERE id = $1', [clienteId]);
    if (r1.rowCount === 0) {
      await client.query('ROLLBACK');
      console.log('❌ Cliente não encontrado');
      return false;
    }

    // verifica pedidos relacionados
    const r2 = await client.query('SELECT id FROM pedidos WHERE cliente_id = $1 LIMIT 1', [clienteId]);
    if (r2.rowCount > 0) {
      await client.query('ROLLBACK');
      console.log('❌ Cliente possui pedidos e não pode ser excluído');
      return false;
    }

    await client.query('DELETE FROM clientes WHERE id = $1', [clienteId]);
    await client.query('COMMIT');
    console.log('✅ Cliente excluído com sucesso');
    return true;
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Erro ao excluir cliente:', err.message);
    return false;
  } finally {
    client.release();
  }
}

// ===========================
// PRODUTOS
// ===========================
async function adicionarProduto(nome, preco, estoque = 0) {
  const erros = validarProduto(nome, preco);
  if (erros.length) {
    console.error('❌ Erros de validação:', erros);
    return null;
  }

  const client = await pool.connect();
  try {
    const res = await client.query(
      'INSERT INTO produtos (nome, preco, estoque) VALUES ($1, $2, $3) RETURNING *',
      [nome, preco, estoque]
    );
    console.log(`✅ Produto "${nome}" adicionado (ID: ${res.rows[0].id})`);
    return res.rows[0];
  } catch (err) {
    console.error('❌ Erro ao adicionar produto:', err.message);
    return null;
  } finally {
    client.release();
  }
}

async function listarProdutos() {
  const client = await pool.connect();
  try {
    const res = await client.query('SELECT id, nome, preco, estoque FROM produtos ORDER BY nome');
    return res.rows;
  } catch (err) {
    console.error('❌ Erro ao listar produtos:', err.message);
    return [];
  } finally {
    client.release();
  }
}

async function atualizarEstoque(produtoId, novaQuantidade) {
  if (!Number.isInteger(novaQuantidade) || novaQuantidade < 0) {
    console.error('❌ Quantidade inválida');
    return null;
  }
  const client = await pool.connect();
  try {
    const res = await client.query(
      'UPDATE produtos SET estoque = $1 WHERE id = $2 RETURNING id, nome, estoque',
      [novaQuantidade, produtoId]
    );
    if (res.rowCount === 0) {
      console.log('❌ Produto não encontrado');
      return null;
    }
    console.log(`✅ Estoque atualizado: ${res.rows[0].nome} -> ${res.rows[0].estoque}`);
    return res.rows[0];
  } catch (err) {
    console.error('❌ Erro ao atualizar estoque:', err.message);
    return null;
  } finally {
    client.release();
  }
}

// ===========================
// PEDIDOS
// ===========================
// criarPedido(clienteId, itens)
// itens: [ { produtoId, quantidade }, ... ]
async function criarPedido(clienteId, itens) {
  if (!Array.isArray(itens) || itens.length === 0) {
    console.error('❌ Itens do pedido inválidos');
    return null;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. validar cliente
    const rCliente = await client.query('SELECT id FROM clientes WHERE id = $1', [clienteId]);
    if (rCliente.rowCount === 0) {
      await client.query('ROLLBACK');
      console.error('❌ Cliente não encontrado');
      return null;
    }

    // 2. validar produtos, calcular total e checar estoque
    let valorTotal = 0;
    const itensDetalhados = [];

    for (const item of itens) {
      const { produtoId, quantidade } = item;
      if (!produtoId || !Number.isInteger(quantidade) || quantidade <= 0) {
        await client.query('ROLLBACK');
        console.error('❌ Item inválido:', item);
        return null;
      }

      const rProd = await client.query('SELECT id, nome, preco, estoque FROM produtos WHERE id = $1', [produtoId]);
      if (rProd.rowCount === 0) {
        await client.query('ROLLBACK');
        console.error(`❌ Produto ${produtoId} não encontrado`);
        return null;
      }

      const prod = rProd.rows[0];
      if (prod.estoque < quantidade) {
        await client.query('ROLLBACK');
        console.error(`❌ Estoque insuficiente para "${prod.nome}" (tem ${prod.estoque}, pedido ${quantidade})`);
        return null;
      }

      const precoUnit = Number(prod.preco);
      valorTotal += precoUnit * quantidade;
      itensDetalhados.push({
        produtoId,
        quantidade,
        precoUnit
      });
    }

    // 3. inserir pedido
    const rPedido = await client.query(
      'INSERT INTO pedidos (cliente_id, valor_total) VALUES ($1, $2) RETURNING id, data_pedido',
      [clienteId, valorTotal]
    );
    const pedidoId = rPedido.rows[0].id;

    // 4. inserir itens e atualizar estoque
    for (const it of itensDetalhados) {
      await client.query(
        'INSERT INTO pedido_itens (pedido_id, produto_id, quantidade, preco_unitario) VALUES ($1, $2, $3, $4)',
        [pedidoId, it.produtoId, it.quantidade, it.precoUnit]
      );
      // decrementar estoque
      await client.query(
        'UPDATE produtos SET estoque = estoque - $1 WHERE id = $2',
        [it.quantidade, it.produtoId]
      );
    }

    await client.query('COMMIT');
    console.log(`✅ Pedido criado (ID: ${pedidoId}) - Valor total: R$ ${valorTotal.toFixed(2)}`);
    return { pedidoId, valorTotal };
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Erro ao criar pedido:', err.message);
    return null;
  } finally {
    client.release();
  }
}

// Relatório de vendas por cliente
async function relatorioVendas() {
  const client = await pool.connect();
  try {
    const res = await client.query(`
      SELECT c.id as cliente_id, c.nome, c.email, COUNT(p.id) AS pedidos, COALESCE(SUM(p.valor_total),0) AS total_gasto
      FROM clientes c
      LEFT JOIN pedidos p ON p.cliente_id = c.id
      GROUP BY c.id, c.nome, c.email
      ORDER BY total_gasto DESC
    `);

    return res.rows.map(r => ({
      cliente_id: r.cliente_id,
      nome: r.nome,
      email: r.email,
      pedidos: Number(r.pedidos),
      total_gasto: Number(r.total_gasto)
    }));
  } catch (err) {
    console.error('❌ Erro ao gerar relatório de vendas:', err.message);
    return [];
  } finally {
    client.release();
  }
}

// ===========================
// FUNÇÃO MAIN (exemplo de uso)
// ===========================
async function main() {
  console.log('🏪 SISTEMA DE GERENCIAMENTO DE LOJA - DEMO\n');

  // adicionar clientes (exemplo)
  await adicionarCliente('Déric Martins', 'martins@email.com', '11999999999');
  await adicionarCliente('Maria Santos', 'maria@email.com', '11988888888');

  // adicionar produtos (exemplo)
  await adicionarProduto('Notebook Dell', 3500.00, 5);
  await adicionarProduto('Mouse Logitech', 80.00, 25);

  // criar pedido de exemplo (assumindo IDs conhecidos — ajuste conforme seu DB)
  const clientes = await listarClientes();
  const produtos = await listarProdutos();
  if (clientes.length && produtos.length >= 2) {
    const clienteId = clientes[0].id;
    const produtoA = produtos[0].id;
    const produtoB = produtos[1].id;

    await criarPedido(clienteId, [
      { produtoId: produtoA, quantidade: 1 },
      { produtoId: produtoB, quantidade: 2 }
    ]);
  }

  // mostrar relatório
  const rel = await relatorioVendas();
  console.log('\n📊 Relatório de Vendas por Cliente:');
  rel.forEach(r => {
    console.log(`- ${r.nome} (${r.email}) — Pedidos: ${r.pedidos} — Total gasto: R$ ${r.total_gasto.toFixed(2)}`);
  });

  // demonstrar busca
  const busca = await buscarCliente('Déric');
  console.log('\n🔎 Resultado da busca por "Déric":', busca);

  // atualizar estoque (exemplo)
  if (produtos.length) {
    await atualizarEstoque(produtos[0].id, 10);
  }

  // exemplo de exclusão (vai falhar se o cliente tiver pedidos)
  // await excluirCliente(clientes[0].id);

  console.log('\n✅ Demo concluída');
}

// executar apenas se chamado direto
if (require.main === module) {
  main()
    .catch(err => console.error('Erro no main:', err))
    .finally(() => {
      // não encerra o pool imediatamente para permitir inspeção; se quiser encerrar:
      // pool.end();
    });
}

// exportar funções para testes ou uso programático
module.exports = {
  adicionarCliente,
  listarClientes,
  buscarCliente,
  excluirCliente,
  adicionarProduto,
  listarProdutos,
  atualizarEstoque,
  criarPedido,
  relatorioVendas,
  pool
};
