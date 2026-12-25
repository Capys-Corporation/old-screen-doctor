const today = {
  hours: { open: '6:00', close: '17:00' },
  bread: [
    { name: 'Rye loaf', price: 48 },
    { name: 'Seed loaf', price: 52, oven: { hot: true } },
    { name: 'Vetkoek with mince', price: 35 },
    { name: 'Koeksisters, six', price: 40, oven: { hot: true } },
    { name: 'Roosterkoek', price: 18 },
  ],
};

const row = (item) => `<li><span>${item.name}</span>${item.oven?.hot ? '<span class="hot">Just out of the oven</span>' : ''}<span class="price">R${item.price}</span></li>`;

document.getElementById('menu').innerHTML = `
  <div class="top"><h1>Corner Bakery</h1><p class="open">Open ${today.hours.open} to ${today.hours.close}</p></div>
  <ul>${today.bread.map(row).join('')}</ul>`;
