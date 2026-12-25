const shop = { name: 'Corner Bakery', hours: { monday: '6 to 5' } };
const root = document.getElementById('root');
const line = shop.hours?.monday ?? 'closed';
root.innerHTML = '<h1>' + shop.name + '</h1><p>Monday: ' + line + '</p>';
