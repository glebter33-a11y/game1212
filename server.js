const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

// Раздаем статические файлы
app.use(express.static(__dirname));

// Отдаем index.html для всех маршрутов
app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

const PORT = process.env.PORT || 3000;

// Игровое состояние
const gameState = {
    players: {},
    bullets: [],
    map: {
        width: 2000,
        height: 2000
    }
};

io.on('connection', (socket) => {
    console.log('Новый игрок подключен:', socket.id);
    
    socket.on('join', (data) => {
        // Генерируем цвет в зависимости от персонажа
        const getCharacterColor = (character) => {
            const colors = {
                soldier: '#4a90e2',
                ninja: '#9013fe',
                robot: '#f5a623'
            };
            return colors[character] || '#4a90e2';
        };
        
        gameState.players[socket.id] = {
            id: socket.id,
            username: data.username,
            character: data.character,
            color: getCharacterColor(data.character),
            x: Math.random() * gameState.map.width,
            y: Math.random() * gameState.map.height,
            health: 100,
            kills: 0,
            ammo: 30,
            lastShot: Date.now()
        };
        
        // Отправляем текущее состояние новому игроку
        socket.emit('init', {
            type: 'init',
            me: gameState.players[socket.id],
            players: gameState.players,
            bullets: gameState.bullets,
            myId: socket.id
        });
        
        // Уведомляем всех о новом игроке
        io.emit('playerJoined', {
            type: 'playerJoined',
            username: data.username,
            playerCount: Object.keys(gameState.players).length
        });
        
        console.log(`Игрок ${data.username} присоединился. Всего игроков: ${Object.keys(gameState.players).length}`);
    });
    
    socket.on('move', (data) => {
        const player = gameState.players[socket.id];
        if (!player) return;
        
        player.x = Math.max(0, Math.min(gameState.map.width, player.x + data.movement.x));
        player.y = Math.max(0, Math.min(gameState.map.height, player.y + data.movement.y));
    });
    
    socket.on('shoot', (data) => {
        const player = gameState.players[socket.id];
        if (!player || player.health <= 0 || player.ammo <= 0) return;
        
        const now = Date.now();
        if (now - player.lastShot < 200) return; // Ограничение скорости стрельбы
        
        player.lastShot = now;
        player.ammo--;
        
        const bullet = {
            id: socket.id + '-' + Date.now(),
            playerId: socket.id,
            x: player.x,
            y: player.y,
            angle: data.angle,
            speed: 10,
            damage: 20
        };
        
        gameState.bullets.push(bullet);
        
        // Удалить пулю через 2 секунды
        setTimeout(() => {
            gameState.bullets = gameState.bullets.filter(b => b.id !== bullet.id);
        }, 2000);
    });
    
    socket.on('chatMessage', (data) => {
        const player = gameState.players[socket.id];
        if (!player) return;
        
        io.emit('chatMessage', {
            type: 'chatMessage',
            username: player.username,
            message: data.message
        });
    });
    
    socket.on('disconnect', () => {
        const player = gameState.players[socket.id];
        if (player) {
            delete gameState.players[socket.id];
            io.emit('playerLeft', {
                type: 'playerLeft',
                username: player.username,
                playerCount: Object.keys(gameState.players).length
            });
            
            console.log(`Игрок ${player.username} отключился. Всего игроков: ${Object.keys(gameState.players).length}`);
        }
    });
});

// Игровой цикл сервера (60 FPS)
setInterval(() => {
    // Обновление позиций пуль
    gameState.bullets.forEach(bullet => {
        bullet.x += Math.cos(bullet.angle) * bullet.speed;
        bullet.y += Math.sin(bullet.angle) * bullet.speed;
        
        // Проверка столкновений
        Object.values(gameState.players).forEach(player => {
            if (player.id !== bullet.playerId && 
                player.health > 0 &&
                Math.sqrt(Math.pow(player.x - bullet.x, 2) + Math.pow(player.y - bullet.y, 2)) < 20) {
                
                player.health -= bullet.damage;
                gameState.bullets = gameState.bullets.filter(b => b.id !== bullet.id);
                
                io.emit('playerHit', {
                    type: 'playerHit',
                    victimId: player.id,
                    damage: bullet.damage
                });
                
                if (player.health <= 0) {
                    player.health = 0;
                    const shooter = gameState.players[bullet.playerId];
                    if (shooter) {
                        shooter.kills++;
                        io.emit('playerKilled', {
                            type: 'playerKilled',
                            killer: shooter.username,
                            victim: player.username
                        });
                    }
                    
                    // Респавн через 3 секунды
                    setTimeout(() => {
                        if (gameState.players[player.id]) {
                            player.x = Math.random() * gameState.map.width;
                            player.y = Math.random() * gameState.map.height;
                            player.health = 100;
                            player.ammo = 30;
                        }
                    }, 3000);
                }
            }
        });
        
        // Удаление пуль за пределами карты
        if (bullet.x < 0 || bullet.x > gameState.map.width || 
            bullet.y < 0 || bullet.y > gameState.map.height) {
            gameState.bullets = gameState.bullets.filter(b => b.id !== bullet.id);
        }
    });
    
    // Отправка обновлений состояния всем клиентам
    io.emit('update', {
        type: 'update',
        players: gameState.players,
        bullets: gameState.bullets
    });
}, 1000 / 60);

server.listen(PORT, () => {
    console.log(`Сервер запущен на порту ${PORT}`);
    console.log(`Доступен по адресу: http://localhost:${PORT}`);
});