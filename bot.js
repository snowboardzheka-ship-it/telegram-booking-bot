const { Telegraf } = require('telegraf');
const { Markup } = require('telegraf');
const sqlite3 = require('sqlite3').verbose();

// Настройки бота - нужно заменить на реальные
const BOT_TOKEN = 'YOUR_BOT_TOKEN';

// Инициализация бота
const bot = new Telegraf(BOT_TOKEN);

// База данных
const db = new sqlite3.Database('./booking.db');

// Создание таблиц
db.serialize(() => {
    db.run(`CREATE TABLE IF NOT EXISTS services (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        description TEXT,
        price INTEGER NOT NULL,
        duration INTEGER NOT NULL
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS bookings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        service_id INTEGER NOT NULL,
        datetime TEXT NOT NULL,
        client_name TEXT NOT NULL,
        client_phone TEXT NOT NULL,
        status TEXT DEFAULT 'confirmed',
        FOREIGN KEY (service_id) REFERENCES services (id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS available_times (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        service_id INTEGER NOT NULL,
        date TEXT NOT NULL,
        time TEXT NOT NULL,
        is_available BOOLEAN DEFAULT 1,
        FOREIGN KEY (service_id) REFERENCES services (id)
    )`);
});

// Добавление тестовых услуг
const insertServices = () => {
    const services = [
        { name: 'Стрижка', description: 'Мужская стрижка', price: 1500, duration: 60 },
        { name: 'Маникюр', description: 'Классический маникюр', price: 1200, duration: 90 },
        { name: 'Массаж лица', description: 'Очищающий массаж', price: 2000, duration: 60 },
        { name: 'Консультация', description: 'Индивидуальная консультация', price: 0, duration: 30 }
    ];

    services.forEach(service => {
        db.run(
            'INSERT OR IGNORE INTO services (name, description, price, duration) VALUES (?, ?, ?, ?)',
            [service.name, service.description, service.price, service.duration]
        );
    });
};

insertServices();

// Функции для работы с БД
const getServices = () => {
    return new Promise((resolve, reject) => {
        db.all('SELECT * FROM services', (err, rows) => {
            if (err) reject(err);
            else resolve(rows);
        });
    });
};

const getServiceById = (id) => {
    return new Promise((resolve, reject) => {
        db.get('SELECT * FROM services WHERE id = ?', [id], (err, row) => {
            if (err) reject(err);
            else resolve(row);
        });
    });
};

const getAvailableTimes = (serviceId, date) => {
    return new Promise((resolve, reject) => {
        db.all(
            'SELECT * FROM available_times WHERE service_id = ? AND date = ? AND is_available = 1',
            [serviceId, date],
            (err, rows) => {
                if (err) reject(err);
                else resolve(rows);
            }
        );
    });
};

const createBooking = (userId, serviceId, datetime, clientName, clientPhone) => {
    return new Promise((resolve, reject) => {
        db.run(
            'INSERT INTO bookings (user_id, service_id, datetime, client_name, client_phone) VALUES (?, ?, ?, ?, ?)',
            [userId, serviceId, datetime, clientName, clientPhone],
            function(err) {
                if (err) reject(err);
                else resolve(this.lastID);
            }
        );
    });
};

// Команды бота
bot.start(async (ctx) => {
    await ctx.reply(
        '🏥 Добро пожаловать в систему онлайн-записи!\n\nВыберите действие:',
        Markup.keyboard([
            ['📋 Посмотреть услуги', '📅 Записаться'],
            ['📊 Мои записи', 'ℹ️ Контакты']
        ]).resize()
    );
});

bot.hears('📋 Посмотреть услуги', async (ctx) => {
    try {
        const services = await getServices();
        let message = '📋 ДОСТУПНЫЕ УСЛУГИ:\n\n';
        
        services.forEach(service => {
            message += `• ${service.name} - ${service.price}₽ (${service.duration} мин)\n`;
            message += `  ${service.description}\n\n`;
        });
        
        await ctx.reply(message);
    } catch (error) {
        await ctx.reply('❌ Ошибка при получении списка услуг');
    }
});

bot.hears('📅 Записаться', async (ctx) => {
    try {
        const services = await getServices();
        const keyboard = services.map(service => [
            `${service.name} - ${service.price}₽`
        ]);
        keyboard.push(['🔙 Назад']);
        
        await ctx.reply(
            '📅 ВЫБЕРИТЕ УСЛУГУ:',
            Markup.keyboard(keyboard).resize()
        );
    } catch (error) {
        await ctx.reply('❌ Ошибка при загрузке услуг');
    }
});

// Обработка выбора услуги
bot.on('text', async (ctx) => {
    const text = ctx.message.text;
    
    if (text.includes('🔙 Назад')) {
        await ctx.reply(
            'Главное меню:',
            Markup.keyboard([
                ['📋 Посмотреть услуги', '📅 Записаться'],
                ['📊 Мои записи', 'ℹ️ Контакты']
            ]).resize()
        );
        return;
    }
    
    // Получаем услугу по названию
    try {
        const services = await getServices();
        const selectedService = services.find(service => 
            text.includes(service.name) && text.includes(service.price.toString())
        );
        
        if (selectedService) {
            ctx.session = ctx.session || {};
            ctx.session.selectedService = selectedService;
            
            await ctx.reply(
                `✅ Выбрана услуга: ${selectedService.name}\n\n` +
                `💰 Стоимость: ${selectedService.price}₽\n` +
                `⏱️ Продолжительность: ${selectedService.duration} мин\n\n` +
                `📅 Введите дату записи в формате ДД.ММ.ГГГГ:\n` +
                `(например, 26.11.2025)`,
                Markup.keyboard([['🔙 Назад']]).resize()
            );
        }
    } catch (error) {
        console.error('Error:', error);
    }
});

// Обработка ввода даты
bot.on('text', async (ctx) => {
    const text = ctx.message.text;
    const service = ctx.session?.selectedService;
    
    if (service && !text.includes('🔙 Назад') && !text.includes('Москва') && text.match(/\d{2}\.\d{2}\.\d{4}/)) {
        const date = text;
        
        // Генерируем временные слоты (работаем с 9:00 до 18:00)
        const times = [];
        for (let hour = 9; hour < 18; hour++) {
            times.push(`${hour}:00`);
            if (hour < 17) times.push(`${hour}:30`);
        }
        
        const keyboard = times.map(time => [`${date} ${time}`]);
        keyboard.push(['🔙 Назад']);
        
        await ctx.reply(
            `📅 Выбранная дата: ${date}\n\n⏰ ВЫБЕРИТЕ ВРЕМЯ:`,
            Markup.keyboard(keyboard).resize()
        );
        
        ctx.session = ctx.session || {};
        ctx.session.selectedDate = date;
    }
});

// Обработка выбора времени
bot.on('text', async (ctx) => {
    const text = ctx.message.text;
    const service = ctx.session?.selectedService;
    const date = ctx.session?.selectedDate;
    
    if (service && date && text.match(/\d{2}\.\d{2}\.\d{4}\s\d{1,2}:\d{2}/)) {
        const datetime = text;
        
        await ctx.reply(
            `✅ Выбрано время: ${datetime}\n\n` +
            `📝 Теперь введите ваше имя:`,
            Markup.keyboard([['🔙 Назад']]).resize()
        );
        
        ctx.session = ctx.session || {};
        ctx.session.selectedDatetime = datetime;
    }
});

// Обработка имени
bot.on('text', async (ctx) => {
    const text = ctx.message.text;
    const service = ctx.session?.selectedService;
    const datetime = ctx.session?.selectedDatetime;
    
    if (service && datetime && text.length > 1 && !text.includes('🔙 Назад')) {
        const clientName = text;
        
        await ctx.reply(
            `👤 Имя: ${clientName}\n\n` +
            `📱 Введите номер телефона:`,
            Markup.keyboard([['🔙 Назад']]).resize()
        );
        
        ctx.session = ctx.session || {};
        ctx.session.clientName = clientName;
    }
});

// Обработка телефона и создание записи
bot.on('text', async (ctx) => {
    const text = ctx.message.text;
    const service = ctx.session?.selectedService;
    const datetime = ctx.session?.selectedDatetime;
    const clientName = ctx.session?.clientName;
    
    if (service && datetime && clientName && text.match(/\+?[78]?\d{10,}/)) {
        const clientPhone = text;
        
        try {
            const bookingId = await createBooking(
                ctx.from.id,
                service.id,
                datetime,
                clientName,
                clientPhone
            );
            
            await ctx.reply(
                `✅ ЗАПИСЬ СОЗДАНА!\n\n` +
                `🎫 Номер записи: #${bookingId}\n` +
                `📅 Дата и время: ${datetime}\n` +
                `👤 Имя: ${clientName}\n` +
                `📱 Телефон: ${clientPhone}\n\n` +
                `💰 Стоимость: ${service.price}₽\n\n` +
                `❗ Обязательно позвоните за час до приема!`,
                Markup.keyboard([
                    ['📊 Мои записи'],
                    ['🔙 В главное меню']
                ]).resize()
            );
            
            // Очищаем сессию
            ctx.session = {};
            
        } catch (error) {
            await ctx.reply('❌ Ошибка при создании записи. Попробуйте еще раз.');
        }
    }
});

// Просмотр записей пользователя
bot.hears('📊 Мои записи', async (ctx) => {
    db.all(
        'SELECT b.*, s.name as service_name FROM bookings b JOIN services s ON b.service_id = s.id WHERE b.user_id = ? ORDER BY b.datetime DESC',
        [ctx.from.id],
        async (err, rows) => {
            if (err) {
                await ctx.reply('❌ Ошибка при получении записей');
                return;
            }
            
            if (rows.length === 0) {
                await ctx.reply('📝 У вас пока нет записей');
                return;
            }
            
            let message = '📊 ВАШИ ЗАПИСИ:\n\n';
            rows.forEach(booking => {
                message += `🎫 Запись #${booking.id}\n`;
                message += `📅 ${booking.datetime}\n`;
                message += `🏥 ${booking.service_name}\n`;
                message += `👤 ${booking.client_name}\n`;
                message += `📱 ${booking.client_phone}\n`;
                message += `📊 Статус: ${booking.status}\n\n`;
            });
            
            await ctx.reply(message);
        }
    );
});

// Контакты
bot.hears('ℹ️ Контакты', async (ctx) => {
    await ctx.reply(
        'ℹ️ КОНТАКТЫ:\n\n' +
        '📍 Адрес: ул. Примерная, д. 1\n' +
        '📞 Телефон: +7 (999) 123-45-67\n' +
        '⏰ Время работы: 9:00 - 18:00\n' +
        '📧 Email: info@example.com'
    );
});

// Возврат в главное меню
bot.hears('🔙 В главное меню', async (ctx) => {
    ctx.session = {};
    await ctx.reply(
        'Главное меню:',
        Markup.keyboard([
            ['📋 Посмотреть услуги', '📅 Записаться'],
            ['📊 Мои записи', 'ℹ️ Контакты']
        ]).resize()
    );
});

// Обработка ошибок
bot.catch((err, ctx) => {
    console.log(`Error for ${ctx.updateType}:`, err);
});

// Запуск бота
bot.launch().then(() => {
    console.log('🤖 Бот запущен...');
});

// Graceful shutdown
process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));