// Sends a document straight to a network printer's raw port (JetDirect, usually 9100).
// The Konica Minolta C558 accepts PDF direct print this way; confirm the option is enabled on site.
import net from 'node:net';

export function sendRaw({ host, port, data, timeoutMs = 15_000 }) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    socket.setTimeout(timeoutMs);
    socket.on('connect', () => socket.end(data));
    socket.on('timeout', () => socket.destroy(new Error('Printer timed out')));
    socket.on('error', reject);
    socket.on('close', (hadError) => {
      if (!hadError) resolve();
    });
  });
}
