const shop = Object.fromEntries([['name', 'Corner Bakery']]);
document.getElementById('root').innerHTML = `<h1>${shop?.name}</h1><p>Fresh from six in the morning.</p>`;
