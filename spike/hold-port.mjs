import net from 'node:net';
const server = net.createServer((socket) => socket.end('held\n'));
server.listen(8090, '127.0.0.1', () => console.log('holding 8090'));
setInterval(() => {}, 1000000);
