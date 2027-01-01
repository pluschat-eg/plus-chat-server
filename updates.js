'use strict';
/**
 * بيانات تحديث التطبيق (v1.1.4): الكلام اللي بيظهر جوه البرنامج جاي من هنا
 * على السيرفر، مش مكتوب جوه كود التطبيق. عند كل إصدار جديد:
 *  1) ضيف الإصدار فوق في RELEASES بكلام بسيط بالمصري في 3 أقسام:
 *     fixed «صلّحنا إيه» / improved «حسّنا إيه» / added «ضفنا إيه».
 *  2) بعد بناء ملف الناس العام، حط حجمه بالبايت وبصمة SHA256 بتاعته،
 *     وخلّي published: true. قبل كده التطبيق مش هيعرضه كتحديث متاح،
 *     بس هيقدر يوري «إيه الجديد» لو الإصدار ده هو اللي شغال على الموبايل.
 *  3) mandatory: true مسموحة بس لو security: true (مشكلة أمان)،
 *     وأي حاجة غير كده بتترفض في validate() والاختبارات.
 * ممكن كمان تبديل البيانات كلها من غير تعديل كود بمتغير بيئة
 * UPDATE_MANIFEST_JSON (نفس شكل RELEASES كمصفوفة JSON) على السيرفر بس.
 */
const RELEASES = [
  {
    version: '1.5.20', versionCode: 81, releasedAt: '2027-01-02',
    published: true,
    sizeBytes: 30586195,
    sha256: '1d0b1a3a1d81f31f6dd2764b03834a3e32eb1dfab2447d73f8425183bfe3fcb4',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.20/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        '🛠 تكة إرسال واستقبال الرسائل بقت قصيرة وفورية، وتكة الاستقبال بتشتغل وانت فاتح الشات.',
      ],
      improved: [
        '⚡ حركة فتح وقفل الشات وباقي الشاشات بقت أخف وأسرع.',
      ],
      added: [
        '✨ الحالات اتنظمت في أقسام «أحدث التحديثات» و«المشاهدة» و«الحالات المكتومة»، مع أزرار قلم وكاميرا عائمة.',
      ],
    },
  },
  {
    version: '1.5.19', versionCode: 80, releasedAt: '2027-01-02',
    published: true,
    sizeBytes: 30601999,
    sha256: '5b0c619c38639612c496ef068f0791711599d19ec2fb1e0a1ae21a45d9554d60',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.19/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        '🛠 شات «أنت» بقى ثابت فوق قائمة الدردشات دايمًا، ومش هيختفي تحت المحادثات ولا في الأرشيف ولا الدردشات المقفولة.',
      ],
      improved: [
        '⚡ هتلاقي «مراسلة نفسك» أول شات على طول لملاحظاتك وصورك وملفاتك.',
        '🎨 ألوان الشات بقت مشبعة وواضحة، مش باهتة.',
      ],
      added: [
        '✨ «أنت» بقى أول واحد في جهات الاتصال والبحث كمان، دوس عليه وكلّم نفسك على طول.',
        '😀 إيموجي ملونة كاملة كل الفئات بخط مفتوح الترخيص، شكلها ثابت على كل الموبايلات.',
      ],
    },
  },
  {
    version: '1.5.18', versionCode: 79, releasedAt: '2027-01-02',
    published: true,
    sizeBytes: 20599326,
    sha256: '152e2d04415d36302b1fbc87ec66dc5894469d4045e666ce62ac60fafa2001ba',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.18/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        '🛠 وقت الرسالة وعلامتين الصح بقوا باينين دايمًا، عربي وإنجليزي.',
      ],
      improved: [
        '⚡ فقاعة الرسالة أوضح والوقت في مكانه تحت النص على طول.',
      ],
      added: [
        '✨ ملصقات جديدة في فئة «جديدة ⭐» و٤ ثيمات جديدة: زمردي ومرجاني ورملي وعنبي.',
        '✨ شارة مميزة ⭐ جنب اسمك من الإعدادات ← الاشتراكات، مجانًا.',
        '✨ نسخة احتياطية بملف تحفظه في سحابتك بنفسك وتستعيده في أي وقت.',
        '✨ مواقيت الصلاة: اختار مدينتك أو موقعك تلقائيًا، مع إشعار اختياري عند كل صلاة.',
      ],
    },
  },
  {
    version: '1.5.17', versionCode: 78, releasedAt: '2027-01-01',
    published: true,
    sizeBytes: 20582942,
    sha256: 'ca290ddb0e5b2d8189e9e38dd630ca8b157d780f1cef7f79f57333b6815cc4a3',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.17/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        '🛠 صوتا إرسال واستقبال الرسائل اتبدّلوا وبقوا في مكانهم الصح.',
      ],
      improved: [
        '⚡ نغمة قصيرة نضيفة مع كل رسالة تبعتها أو توصلك وانت فاتح الشات.',
      ],
      added: [
        '✨ تقدر تقفل أصوات المحادثة من الإعدادات ← الإشعارات في أي وقت.',
      ],
    },
  },
  {
    version: '1.5.16', versionCode: 77, releasedAt: '2027-01-01',
    published: true,
    sizeBytes: 20582942,
    sha256: 'b912a6674c5477d6dda0545980e713c4cd7293a5e3578eff341880e010e3844f',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.16/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        '🛠 أصوات إرسال واستقبال الرسائل بقت نغمات قصيرة نضيفة من غير تشويش في أولها.',
      ],
      improved: [
        '⚡ الأصوات أخف وأوضح، وبتسكت لو موبايلك صامت أو أصوات المحادثة مقفولة.',
      ],
      added: [
        '✨ تقدر تقفل أصوات المحادثة من الإعدادات ← الإشعارات في أي وقت.',
      ],
    },
  },
  {
    version: '1.5.15', versionCode: 76, releasedAt: '2027-01-01',
    published: true,
    sizeBytes: 20538770,
    sha256: 'a9de022074c36fcb282539b9f8a54c5f9065ee8cbb387ff603573d948cd45f67',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.15/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        '🛠 صوت الرسائل جوه الشات اتصلح: هتسمع صوت وصول الرسالة وانت فاتح نفس المحادثة، بعد ما كان ساكت فيها.',
      ],
      improved: [
        '⚡ أصوات المحادثة بقت نغمات قصيرة واضحة للإرسال والاستقبال، وبتسكت لو موبايلك صامت أو المحادثة مكتومة.',
      ],
      added: [
        '✨ صوت إرسال مع كل رسالة تبعتها من الشات، وتقدر تقفل أصوات المحادثة من الإعدادات ← الإشعارات.',
      ],
    },
  },
  {
    version: '1.5.14', versionCode: 75, releasedAt: '2027-01-01',
    published: true,
    sizeBytes: 20538766,
    sha256: '760f1aaf60f1949dd48451321d548fa5cf4559949c0ad316b5f9cf592f0a6304',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.14/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        '🛠 إشعارات مكالمات الفيديو والصوت اتصلحت: المكالمة الواردة بترن وبتظهر بملء الشاشة حتى والتطبيق مقفول، ولو إشعار ضاع السيرفر بيبعته تاني لحد ما جهازك يأكد الرنين.',
        '🛠 مكالمة حسابك التاني بقت ترن زي أي مكالمة بدل ما توصل كإشعار عادي.',
      ],
      improved: [
        '⚡ لو النظام مانع إشعار المكالمة بملء الشاشة، التطبيق هيقولك ويديك زر يفتح الإعداد الصح على طول.',
      ],
      added: [
        '✨ مفيش مميزات جديدة في الإصدار ده؛ التركيز كله على إن مكالماتك توصلك وترن في وقتها.',
      ],
    },
  },
  {
    version: '1.5.13', versionCode: 74, releasedAt: '2027-01-01',
    published: true,
    sizeBytes: 20538770,
    sha256: '65f4d964c1c0439463e2b6ced492fa1c57cec212b6fd7ffc7d427917b92bfec4',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.13/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        '🛠 حذف لدى الجميع بقى ظاهر على طول: حدّد رسالتك ودوس السلة وهتلاقي «حذف لدي» و«حذف لدى الجميع» لرسايلك في كل الأنواع ومنها الفويس.',
      ],
      improved: [
        '⚡ الرسالة المحذوفة لدى الجميع بتتمسح بمحتواها ووسائطها واقتباساتها عند الطرف التاني حتى لو كان أوفلاين، ويظهر مكانها «تم حذف هذه الرسالة».',
      ],
      added: [
        '✨ تقدر تحذف أكتر من رسالة من رسايلك لدى الجميع مرة واحدة من التحديد.',
      ],
    },
  },
  {
    version: '1.5.12', versionCode: 73, releasedAt: '2027-01-01',
    published: true,
    sizeBytes: 20538770,
    sha256: '4f13c2cf38ae28532e81b15ca97fd572cdbfe6e306ef77b881f205cce405d2a4',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.12/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        '🛠 حركة فتح وقفل المحادثة اتصلحت بطريقة أندرويد الحديثة: المحادثة بتنزلق أفقيًا فوق قائمة الدردشات والرجوع بنفس الحركة بالعكس، من غير تقليب ولا انضغاط.',
        '🛠 الحركة ما بقتش تتوقف بإعداد مؤثرات الصفحات، فهتظهر على طول ما لم تكن مفعّل تقليل الرسوم المتحركة.',
      ],
      improved: [
        '⚡ شاشة المحادثة بقت أخف وقت الفتح، فالحركة ما تتقطعش وفتح الشات التقيل ما يعلّقش.',
      ],
      added: [
        '✨ مفيش مميزات جديدة في الإصدار ده؛ التركيز كله على سلاسة فتح وقفل المحادثة.',
      ],
    },
  },
  {
    version: '1.5.11', versionCode: 72, releasedAt: '2027-01-01',
    published: true,
    sizeBytes: 20538774,
    sha256: 'cbb66d4e6cde57ef00c76ced033f767b967adf8b5cece18e15bab8e2ea361a3c',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.11/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        '🛠 فتح وقفل المحادثة بقى انزلاق أفقي كامل وناعم فوق قائمة الدردشات، من غير ما الشاشتين يظهروا فوق بعض ولا المحادثة تنضغط أو تتقلب.',
        '🛠 خلفية المحادثة ثابتة ومعتمة وقت الفتح والقفل، حتى مع خلفية صورة أو ثيم خاص لكل شات.',
      ],
      improved: [
        '⚡ أول رسائل المحادثة بتتحمّل في الخلفية زي الإصدار المستقر، ففتح البرنامج والشات التقيل ما يعلّقش وقت الحركة.',
      ],
      added: [
        '✨ مفيش مميزات جديدة في الإصدار ده؛ التركيز كله على سلاسة فتح وقفل المحادثة.',
      ],
    },
  },
  {
    version: '1.5.10', versionCode: 71, releasedAt: '2027-01-01',
    published: true,
    sizeBytes: 20537470,
    sha256: '7211098f0aecc581a226906a4f54cd5f8ddd2ba10fde28cfa56112328cf88b3e',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.10/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        '🛠 إصلاح عاجل: رجّعنا فتح التطبيق والمحادثات لطريقة الإصدار المستقر اللي قبل 1.5.9، بعد ما الإصدار اللي فات عمل مشكلة في الفتح عند بعض المستخدمين.',
        '🛠 شاتاتك وحسابك زي ما هما، والتحديث بيتنزل فوق النسخة اللي عندك من غير مسح.',
      ],
      improved: [
        '⚡ فتح المحادثات رجع يتحمّل في الخلفية زي الإصدار المستقر، من غير تعليق وقت الفتح.',
      ],
      added: [
        '✨ مفيش مميزات جديدة في الإصلاح العاجل ده؛ الأولوية إن البرنامج يفتح ويشتغل ثابت.',
      ],
    },
  },
  {
    version: '1.5.9', versionCode: 70, releasedAt: '2027-01-01',
    published: false,
    sizeBytes: 20555370,
    sha256: '39486fbccff92d775a2a46da47faccd7a64090a5d542f878347b68510a29c444',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.9/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        '🛠 فتح وقفل المحادثة بقى انزلاق ناعم من الجنب فوق قائمة الدردشات، من غير ما الشاشتين يظهروا فوق بعض ولا المحادثة تنضغط أو تتقلب.',
        '🛠 خلفية المحادثة بقت ثابتة ومعتمة وقت الفتح والقفل، حتى مع خلفية صورة أو ثيم خاص لكل شات.',
      ],
      improved: [
        '⚡ المحادثة بتتجهز وتتموضع على آخر رسالة أو أول رسالة غير مقروءة قبل ما الحركة تبدأ، من غير تحميل ظاهر ولا قفزة.',
      ],
      added: [
        '✨ حركة فتح وقفل محادثة جديدة بهوية بلس شات: انزلاق أفقي سريع، والرجوع بنفس الحركة بالعكس بزر الرجوع أو إيماءة الرجوع.',
        '✨ مكالمات جماعية من جوه أي مجموعة: فيديو حتى ٤ مشاركين وصوت حتى ٨، مع كتم الصوت والكاميرا وقلب الكاميرا وإضافة مشارك وإنهاء المكالمة.',
      ],
    },
  },
  {
    version: '1.5.8', versionCode: 69, releasedAt: '2027-01-01',
    published: true,
    sizeBytes: 20537466,
    sha256: '7b6cb509c1f9de9008e00050748e15195427b788a0f8f3615bfab8cfda1d8a61',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.8/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        '🛠 التحديث بقى أوضح من جوه التطبيق: تنزيل بشريط تقدم ونسبة وحجم، وفحص بصمة SHA256 والتوقيع قبل التثبيت، وشاتاتك بتفضل زي ما هي.',
        '🛠 إعداد التحميل التلقائي بقى بيشتغل بجد وبيوفّر الباقة، منفصل للواي فاي وبيانات الموبايل.',
        '🛠 تعديل الرسالة وحذفها عند الكل والريأكت لو اتعملوا من غير نت بيتحفظوا ويتنفذوا أول ما النت يرجع.',
      ],
      improved: [
        '⚡ فتح التطبيق والمحادثات أخف، والبحث جوه المحادثة بيوديك للرسالة نفسها.',
        '📦 النسخة الاحتياطية المحلية بقت أكمل، وبتتحذر قبل التصدير إنها غير مشفرة.',
        '🎤 توفير بيانات المكالمات بقى بيقلل جودة الفيديو فعلًا لتوفير الباقة.',
      ],
      added: [
        '📝 مراسلة نفسك: شات باسمك وجنبه (أنت) لملاحظاتك وصورك وملفاتك، من غير إشعارات ولا مكالمات.',
        '🚩 إبلاغ عن مستخدم من المحادثة أو معلومات جهة الاتصال، مع حظر اختياري.',
        '↩ الرد على الرسائل من الإشعار نفسه من غير ما تفتح التطبيق.',
        '♥ تغيير الريأكت أو حذفه خالص: نفس الإيموجي يلغيه، وإيموجي تاني يبدّله.',
        '🧰 أدوات بلس: فولدرات محفوظة، دفتر جمعية، تذكير ميعاد وفكرني أرد، تقسيم فاتورة، عداد استهلاك باقة، وضع نوم، مواقيت صلاة اختيارية، بحث فولدرات وصور، ومساحة تخزين.',
        '🔕 رسالة صامتة من غير صوت إشعار عند الطرف التاني، وقص الفويس قبل إرساله.',
        '📝 ملاحظة خاصة على أي جهة، وثيم خاص لكل شات، وإشعار تمويهي باسم بلس شات.',
        '🔐 باسورد وهمي لقفل التطبيق يفتح من غير الدردشات المقفولة.',
      ],
    },
  },
  {
    version: '1.5.7', versionCode: 68, releasedAt: '2027-01-01',
    published: true,
    sizeBytes: 20521014,
    sha256: 'ebb7bfdbfe5ef04b57eec15876a98be55a2af3e7ee58946faad08edb74ce5305',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.7/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        '🛠 فتح المحادثة بقى انزلاق خفيف وسريع على آخر رسالة أو أول رسالة غير مقروءة، من غير قفزة ولا تحميل ظاهر.',
        '🛠 قص الصورة بقى بالأركان الأربعة على طول، والنقط الزيادة اختيارية من زر «نقط زيادة».',
      ],
      improved: [
        '✨ شاشة إضافة الحالة بقت أوضح: أيقونات خطية، صور واضحة لحد حواف الشاشة، وزر ألبومات تحت على الشمال.',
        '👁 شاشة مشاهدين الحالة: حلقة على صورة اللي عنده حالة، وعلامة «أعاد المشاركة»، وزر رسالة لكل مشاهد.',
        '🎥 مكالمة الفيديو بقت تفضّل سلاسة الحركة لما النت يضعف بدل ما الصورة تقطع.',
        '⚡ فتح التطبيق والمحادثات بقى أخف: صور وحالات متخزنة في الذاكرة بدل قراءتها من القاعدة كل مرة.',
      ],
      added: [
        '🔔 إشعار لما شخص معين يبقى متصل أو ينزل حالة: فعّله من معلومات جهة الاتصال، مع احترام إخفاء الظهور والحظر.',
        '🔒 طريقة سرية لفتح الدردشات المقفولة من إضافات بلس الذهبية: ٣ ضغطات على زر الزائد أو على كلمة «بلس شات»، وبعدها بصمتك أو رمزك.',
        '♥ الضغط على الملصق بيضيفه للمفضلة، والضغط مرتين على أي رسالة أو صورة أو فيديو بيفتح التفاعلات.',
        '📋 نسخ رسائل متعددة: عادي بالاسم والتاريخ والوقت، أو نسخ بلس نظيف من غير اسم ولا وقت لحد ١٠٠ رسالة.',
        '👥 خصوصية حالة «مشاركة مع…» عشان حالتك توصل لناس معينة بس.',
        '↩ معاينة الرد بقت جوه صندوق الكتابة نفسه بخط ملون واسم صاحب الرسالة.',
        '🖼 خلفية الشات بصورة من المعرض: معاينة وقص وتعتيم، لكل الشاتات أو لشات واحد بس.',
      ],
    },
  },
  {
    version: '1.5.6', versionCode: 67, releasedAt: '2027-01-01',
    published: true,
    sizeBytes: 20504642,
    sha256: '21ee1b7b7902bd2ecec7f655135eab9c0fafff9f7df1070d5c55cf595f0e3492',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.6/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        '🛠 إصلاح تقل التطبيق: السيرفر بقى يجمع الحفظ بدل ما يحفظ كل حاجة مع كل تغيير صغير.',
        '👁 مشاهدات الحالة بقت شاشة كاملة بصور المشاهدين وعدد المشاهدات والردود.',
      ],
      improved: [
        '😊 لوحة الإيموجي بقت أكمل وأسرع في الفتح والبحث.',
        '🔔 صوت خفيف لما توصلك رسالة والتطبيق مفتوح، مع احترام الكتم وعدم الإزعاج.',
        '✨ حركة أنعم في التفاعل والتنقل جوه المحادثة.',
      ],
      added: [
        '👥 إضافة حساب تاني والتبديل بين الحسابين من الإعدادات، وكل حساب بمحادثاته لوحده.',
        '➕ زر + في شريط التفاعلات يفتح كل الإيموجي للتفاعل على أي رسالة.',
      ],
    },
  },
  {
    version: '1.5.5', versionCode: 66, releasedAt: '2027-01-01',
    published: true,
    sizeBytes: 20488254,
    sha256: 'dbe92962e03426daa0b8f2a35909fa8621b449483449a2240283bbaa73fb86b5',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.5/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        '🛠 إصلاح شكل مشاهدات الحالة: ما بقتش قائمة صغيرة، وبقت شاشة كاملة واضحة.',
      ],
      improved: [
        '👁 كبسولة المشاهدات في حالتك بقت بصور اللي شافوا وعدد المشاهدات، واسحب لفوق عشان تفتح المشاهدات على طول.',
        '🕐 وقت الحالة بقى يظهر باليوم والساعة زي «اليوم، ١:١٣ ص».',
      ],
      added: [
        '💚 شاشة مشاهدات جديدة: حالاتك في كروت فوق بعدد التفاعلات والمشاهدات، والردود على حالتك، ومين شافها ووقته، وقلب أخضر على صورة اللي تفاعل معاك.',
        '🔒 كبسولة خصوصية الحالة بقت في شاشة المشاهدات، تقدر تغيّر مين يشوف حالتك من مكانك.',
      ],
    },
  },
  {
    version: '1.5.4', versionCode: 65, releasedAt: '2026-12-28',
    published: true,
    sizeBytes: 20488258,
    sha256: '817af1e8a266dc65794cc567a9049d8541249290630302a578b643f0a09430db',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.4/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        '🛠 إصلاح قائمة اختيار الدولة عند إنشاء الحساب أو تسجيل الدخول، بعد ما كانت مقتصرة على دول قليلة.',
      ],
      improved: [
        '🔎 بحث فوري عن الدولة بالاسم العربي أو الإنجليزي أو كود الاتصال، عشان توصل لأي دولة بسرعة.',
        '🌍 تحسين إدخال أرقام الهواتف الدولية القصيرة والطويلة، مع قبول الأرقام العربية والصيغة الدولية ‎+‎ أو ‎00‎.',
      ],
      added: [
        '🌐 إضافة كل الدول والأقاليم بأكواد الاتصال الدولية في شاشة إدخال رقم الهاتف، ومنها السنغال ‎+221‎.',
      ],
    },
  },
  {
    version: '1.5.3', versionCode: 64, releasedAt: '2026-12-28',
    published: true,
    sizeBytes: 20471874,
    sha256: 'f837d405d5ab6b1dc41be7cb360a5a2b1b8bff05ee85e091fc58fe20f0886a8b',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.3/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        '🛠 إصلاح فيديو الحالة: الفيديو بقى يتضغط قبل النشر ويتشغل من ملف خفيف، فمش هيعلّق التطبيق أو يستهلك ذاكرة كبيرة.',
        '🛠 إصلاح فتح الحالات: قائمة الحالات بتعرض المصغرة بس، والفيديو بيتحمل لما تفتح الحالة.',
        '🛠 الفيديو التالف أو اللي صيغته مش مدعومة بقى يطلع رسالة واضحة بدل ما يقفل التطبيق.',
      ],
      improved: [
        '⚡ تحسين سرعة فتح تبويب التحديثات والحالات وتقليل استهلاك الذاكرة.',
        '🎥 حالة الفيديو بقت لحد ٣٠ ثانية وبجودة خفيفة مناسبة للموبايل والنت.',
      ],
      added: [
        '✂️ قص وضغط تلقائي لفيديو الحالة قبل النشر، مع الحفاظ على الرسم والنص والملصقات اللي ضفتها.',
      ],
    },
  },
  {
    version: '1.5.2', versionCode: 63, releasedAt: '2026-12-28',
    published: true,
    sizeBytes: 20471874,
    sha256: '8de2fee937894a6629b5b53ba855a6698da5885a2949f5f8af16d36c30543964',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.2/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        '🛠 إصلاح ظهور شاشة بيضاء في بعض أقسام الشاشة الرئيسية في الوضع الليلي.',
        '🛠 إصلاح عدم ظهور عدد الحالات الجديدة في بعض أنماط شريط التنقل.',
        '🛠 إصلاح العديد من المشاكل التي كانت تواجه بعض المستخدمين في الإصدار السابق.',
      ],
      improved: [
        '⚡ تحسينات عامة على أداء التطبيق واستقراره لتوفير تجربة استخدام أسرع وأسهل.',
        '🎨 تنظيم جديد وواضح لقائمة الشاشة الرئيسية وإعدادات الخصوصية.',
        '👁 تحسين عرض الحالة: تنزيل أو نسخ الحالة، ومشاهدة صور المشاهدين، وإظهار أو إخفاء مشاهدتك بسرعة.',
      ],
      added: [
        '💎 إضافات بلس الذهبية بتنظيم جديد كامل: الحماية والخصوصية، الثيمات، الإعدادات العامة، الشاشة الرئيسية، شاشة المحادثة، الإشعارات، إدارة الرسائل، الوسائط، مؤثرات التنقل، النسخة الاحتياطية، الويدجت، التحديثات وحول التطبيق (الإعدادات ← إضافات بلس الذهبية).',
        '🛡️ خصوصية أقوى: التحكم في من يتصل بك، ومن يضيفك للمجموعات، ومن يرسل لك رسائل جماعية، مع إخفاء القنوات وأول رسالة وبقاء عداد غير المقروء.',
        '🔒 قفل بلس شات بالبصمة أو الرقم السري أو النقش، مع سؤال احتياطي وخلفية للقفل وإخفاء خط رسم النقش.',
        '🎨 ألوان مخصصة للون الموحد والشريط العلوي والخلفية والقائمة وشريط الإشعارات والبار السفلي، مع أيقونة إشعارات ولونها وخط مستورد من جهازك.',
        '✨ مؤثرات تنقل اختيارية، وتطاير إيموجي عند النقر، وتأثيرات سقوط خفيفة على الشاشة الرئيسية والمحادثات.',
        '🧩 ويدجت بلس شات على الشاشة الرئيسية يعرض عدد غير المقروء وحالتك، مع ألوان قابلة للتخصيص.',
        '🔔 إشعارات جديدة: من متصل، ومن شاهد حالتك، وحذف الرسائل، وحذف الحالات.',
        '✏️ تعديل الرسائل في أي وقت دون التقيد بمدة زمنية.',
        '👨‍🎨 ثيمات محادثات جديدة: محيط وغروب وغابة ولافندر ووردي ونعناع وقهوة ومنتصف الليل.',
        '👁 رسائل نصية للعرض مرة واحدة بالضغط المطول على زر الإرسال.',
        '🔔 إشعارات الحالات الجديدة من الإعدادات ← الإشعارات.',
      ],
    },
  },
  {
    version: '1.5.1', versionCode: 62, releasedAt: '2026-12-28',
    published: false,
    sizeBytes: 20436266,
    sha256: 'ec8d147ceae0c859a896cb901c80bafee71a85c5b561b890c202eef653655edd',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.1/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        '🛠 إصلاح ظهور شاشة بيضاء في بعض أقسام الشاشة الرئيسية في الوضع الليلي.',
        '🛠 إصلاح عدم ظهور عدد الحالات الجديدة في بعض أنماط شريط التنقل.',
        '🛠 إصلاح وصول إشعارات ذكرك في حالة والتفاعل مع حالتك.',
        '🛠 إصلاح العديد من المشاكل التي كانت تواجه بعض المستخدمين في الإصدار السابق.',
      ],
      improved: [
        '🟢 تحسين ظهور الإشعارات العائمة، مع خيار لعرض الإشعارات خارج التطبيق أو وصولها بهدوء (الإعدادات ← الإشعارات).',
        '🟢 تحسين المؤثرات الحركية أثناء التمرير لأعلى ولأسفل في الشاشة الرئيسية.',
        '🟢 تحسين معاينة الوسائط دون الحاجة إلى تنزيلها: الصورة بتظهر من مصغرتها، والكاملة بتتحمل بس لما تفتحها لو قافل التنزيل التلقائي (الإعدادات ← التخزين والبيانات).',
        '🟢 تحسين بعض النصوص والترجمات الخاصة بالخيارات والإعدادات.',
        '🟢 تنظيم قائمة ⋮ في أقسام واضحة: إنشاء، وتنظيم المحادثات، والحساب.',
        '🖼 كل صور وفيديوهات الجهاز بتظهر في المعرض الداخلي عند الإرفاق وإضافة حالة، بعددها.',
        '⚡ تحسينات عامة على أداء التطبيق واستقراره لتوفير تجربة استخدام أفضل.',
      ],
      added: [
        '✏️ تعديل الرسائل في أي وقت! أصبح بإمكانك تعديل رسائلك دون التقيد بمدة زمنية محددة، بكل سهولة ومرونة.',
        '👨‍🎨 ثيمات جديدة للمحادثات! محيط وغروب وغابة ولافندر ووردي ونعناع وقهوة ومنتصف الليل (الإعدادات ← مميزات بلس ← إضافات بلس الذهبية ← ثيمات المحادثات).',
        '👁 رسائل نصية للعرض مرة واحدة! اكتب رسالتك، ثم اضغط مطولًا على زر الإرسال.',
        '🔔 إشعارات الحالات الجديدة! فعّلها من الإعدادات ← الإشعارات عشان يوصلك إشعار لما حد من جهات اتصالك ينشر حالة جديدة.',
      ],
    },
  },
  {
    version: '1.5.0', versionCode: 61, releasedAt: '2026-12-28',
    published: true,
    sizeBytes: 20436502,
    sha256: '5d49e6219475e82a5ee50078961dfac37c54fc1b1a4c19aa428a6543128df6ed',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.5.0/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['إصلاح العديد من المشاكل التي كانت تواجه بعض المستخدمين في الإصدار السابق.'],
      improved: ['تحسينات عامة على أداء التطبيق واستقراره لتوفير تجربة استخدام أفضل.'],
      added: [
        '👁 إمكانية معاينة محتوى المحادثات دون الحاجة إلى فتحها، بضغطة مطولة على المحادثة (الإعدادات ← مميزات بلس ← إضافات بلس الذهبية).',
        '💎 إضافة استوديو الزجاج السائل لتخصيص مظهر شريط التنقل السفلي الزجاجي العائم، مع معاينة مباشرة قبل التطبيق (الإعدادات ← مميزات بلس ← إضافات بلس الذهبية).',
        '🎨 إضافة 12 تصميمًا مختلفًا للشريط السفلي الزجاجي، تشمل زجاج آيفون والكريستال والضبابي والمتدرج والأسود AMOLED والمزيد.',
        '🎨 خيارات متقدمة لتخصيص عرض الشريط وارتفاعه وموضعه واستدارة زواياه والألوان والشفافية والتمويه والإضاءة والظلال وانكسار الضوء والتوهج.',
        '🖼 إمكانية تعيين خلفيات صور تتغير تلقائيًا داخل المحادثات، كل فتح محادثة أو كل ساعة أو كل يوم.',
        '🔊 إضافة الملصقات الصوتية لإضفاء المزيد من المتعة والتفاعل على محادثاتك (الملصقات ← 🔊 صوتية).',
      ],
    },
  },
  {
    version: '1.4.2', versionCode: 60, releasedAt: '2026-12-28',
    published: true,
    sizeBytes: 20420094,
    sha256: 'a27c4b8529d6d800415e51c5f1d10ceb3750d1ee002e8943e06b6f20578b202e',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.4.2/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['تحسين عرض الحالة النصية.'],
      improved: ['شكل أوضح لشاشة الحالة.'],
      added: ['مشاركة الحالة ونسخ نصها.'],
    },
  },
  {
    version: '1.4.1', versionCode: 59, releasedAt: '2026-12-28',
    published: true,
    sizeBytes: 20420094,
    sha256: 'c9b2c145b30bfc9c8b5bcf9bbeb7bdb58e1e919711e7875e7ebd2100f6813e71',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.4.1/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['تحسين عرض الحالة النصية.'],
      improved: ['شكل أوضح لشاشة الحالة.'],
      added: ['عرض مشاهدات الحالة ومشاركتها.'],
    },
  },
  {
    version: '1.4.0', versionCode: 58, releasedAt: '2026-12-28',
    published: true,
    sizeBytes: 20420094,
    sha256: 'd621b50ecc74a28799d7491f1e328d0270dd9752b8f1247811ad7eecd18961ae',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.4.0/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['إصلاح تصغير مكالمة الفيديو.'],
      improved: ['جودة أوضح لمكالمات الفيديو.'],
      added: ['زر تصغير لمكالمة الفيديو.'],
    },
  },
  {
    version: '1.3.9', versionCode: 57, releasedAt: '2026-12-27',
    published: true,
    sizeBytes: 20420074,
    sha256: '85796646ca1c3bb076530cc6162efa1f2088d7f92a934bfe411c8551d92adad5',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.3.9/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['تنظيم تبويب التحديثات والقنوات.', 'إصلاح الرجوع من الإشعارات.'],
      improved: ['عرض أوضح للقنوات المتابَعة.'],
      added: ['استكشاف القنوات والبحث فيها.', 'عرض المكالمات داخل المحادثة.'],
    },
  },
  {
    version: '1.3.8', versionCode: 56, releasedAt: '2026-12-27',
    published: true,
    sizeBytes: 20403690,
    sha256: 'c6971a674d3ef9bbe491b9a1f2290e716402474e6b1f6db6188fffd4bae61314',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.3.8/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['إصلاح إشعارات المكالمات الواردة.', 'إصلاح الشريط السفلي.'],
      improved: ['شكل أوضح للرسائل الصوتية.'],
      added: ['إيقاف التسجيل مؤقتًا واستكماله.', 'سرعات تشغيل للرسائل الصوتية.'],
    },
  },
  {
    version: '1.3.7', versionCode: 55, releasedAt: '2026-12-27',
    published: true,
    sizeBytes: 20403690,
    sha256: '41ae891d24f83aa6f41bcc8655118b5aa8e37b39c214788a266bf1738981f2c6',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.3.7/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['إصلاح الرد على الحالة.', 'تنظيم أزرار الكاميرا.'],
      improved: ['شكل أوضح للمحادثات والحالة النصية.'],
      added: ['تأثيرات لصور الكاميرا.'],
    },
  },
  {
    version: '1.3.6', versionCode: 54, releasedAt: '2026-12-27',
    published: true,
    sizeBytes: 20403690,
    sha256: '9fa5e1b29ebef441c076deab725838f7764b9d297496f2b02684f6f1904a8078',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.3.6/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['تحسين إشعارات المكالمات.'],
      improved: ['شكل أوضح لمكالمات الفيديو والكاميرا.'],
      added: ['إضاءة الشاشة أثناء مكالمة الفيديو.'],
    },
  },
  {
    version: '1.3.5', versionCode: 53, releasedAt: '2026-12-27',
    published: true,
    sizeBytes: 20387306,
    sha256: '3093cc09d5f55be358d6d402bee8f7c5efafa00e8cf2ee42bc6637baacb158c6',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.3.5/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['إصلاح التفاعل مع الحالة والرد عليها.'],
      improved: ['شكل أوضح للحالة والمكالمات.'],
      added: ['معرض صور داخل الكاميرا.', 'إرسال الموقع الحالي.'],
    },
  },
  {
    version: '1.3.4', versionCode: 52, releasedAt: '2026-12-27',
    published: true,
    sizeBytes: 20387306,
    sha256: '5af257829b264a802aab8429dcfc12b1a339a397b200203897c5f12735b81926',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.3.4/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['تنظيم صفحة معلومات جهة الاتصال.'],
      improved: ['أيقونات أوضح.'],
      added: ['مساعدة لاستعادة كلمة السر.'],
    },
  },
  {
    version: '1.3.3', versionCode: 51, releasedAt: '2026-12-27',
    published: true,
    sizeBytes: 20384318,
    sha256: 'bafc65635b60ccce1b9cfcb35a9d9e800c20c0bc254ab0094df2781ce390014b',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.3.3/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['تحسين عرض حساب الدعم.'],
      improved: ['أزرار أوضح في صفحة الدعم.'],
      added: ['وصول أسرع لفريق الدعم.'],
    },
  },
  {
    version: '1.3.2', versionCode: 50, releasedAt: '2026-12-27',
    published: true,
    sizeBytes: 20384322,
    sha256: '771988fed52d462d8f2633cfcdd6ac2eb292e96dcbaf22d9ffc13404c1f04498',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.3.2/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['تنظيم صفحة حساب الدعم.'],
      improved: ['اسم أوضح للحساب الرسمي.'],
      added: ['شاشة المساعدة والملاحظات.'],
    },
  },
  {
    version: '1.3.1', versionCode: 49, releasedAt: '2026-12-27',
    published: true,
    sizeBytes: 20384298,
    sha256: 'b9e4ba2ce27ccbf3c726d3d6d9b511149c3ab12600a70b7067608d63c7c58d9c',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.3.1/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['حماية من انتحال الحساب الرسمي.', 'تحسين قص الصور وعلامات الرسائل.'],
      improved: ['عرض أوضح للحساب الرسمي.'],
      added: ['علامة توثيق للحساب الرسمي.'],
    },
  },
  {
    version: '1.3.0', versionCode: 48, releasedAt: '2026-12-27',
    published: true,
    sizeBytes: 20383586,
    sha256: 'd0f4ba428bc6faf83ace87ed9d4254b40d4188d4336233fed36f5ffaacb15e75',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.3.0/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['تحسين شاشة تعديل الصور.'],
      improved: ['اختيار أوضح لعرض الصورة مرة واحدة.'],
      added: ['ملصقات مصرية جديدة.', 'حفظ الصورة المعدلة في المعرض.'],
    },
  },
  {
    version: '1.2.7', versionCode: 45, releasedAt: '2026-12-27',
    published: true,
    sizeBytes: 20367202,
    sha256: '46b21b36fe93390f30f6a774df6a9debd269ac689ed9f166c6ebf786533a7a58',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.2.7/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['تنظيم شاشة تعديل الصور.'],
      improved: ['أدوات تعديل أسهل.'],
      added: ['التنقل بين أكثر من صورة أثناء التعديل.'],
    },
  },
  {
    version: '1.2.6', versionCode: 44, releasedAt: '2026-12-27',
    published: true,
    sizeBytes: 20367202,
    sha256: '22c1c803cea49079478b77119d5fdbd9558eb5f1f7f030a18149535fa0dbc179',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.2.6/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['إصلاح إرسال الملصقات.', 'تحسين علامات وصول الرسائل.'],
      improved: ['تحديث أسرع لعلامات الرسائل.'],
      added: ['عرض الملصقات القديمة كصور.'],
    },
  },
  {
    version: '1.2.5', versionCode: 43, releasedAt: '2026-12-26',
    published: true,
    sizeBytes: 20367202,
    sha256: '298695eb8b7534fd11944e68bfe17f8652ce4546bfc784e90bfdb5b6342a2f43',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.2.5/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['إصلاح عرض الوسائط في المحادثة.'],
      improved: ['صفحة أوضح للأجهزة المرتبطة.'],
      added: ['ربط جهاز جديد برمز QR.'],
    },
  },
  {
    version: '1.2.4', versionCode: 42, releasedAt: '2026-12-26',
    published: true,
    sizeBytes: 20334398,
    sha256: '3f112548f0b82e550b5b1c94c7b938b32c8a3a8ab2019f3a2467037cdaf8b210',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.2.4/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['تحسين حركة عرض الصور.'],
      improved: ['شكل أوضح لعارض الوسائط.'],
      added: ['خيارات إضافية للصور والفيديو.'],
    },
  },
  {
    version: '1.2.3', versionCode: 41, releasedAt: '2026-12-26',
    published: true,
    sizeBytes: 20334378,
    sha256: 'fb1a144694f397d6f0bc5f03694812e3b4eef90b93b4c29babaa152dc52bd855',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.2.3/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['تحسين تحديد المحادثات.'],
      improved: ['خصوصية أكبر لإشعارات المحادثات المقفولة.'],
      added: ['قفل المحادثات وإخفاؤها.'],
    },
  },
  {
    version: '1.2.2', versionCode: 40, releasedAt: '2026-12-26',
    published: true,
    sizeBytes: 20317994,
    sha256: 'b91c6f5469a6a2a3ffd3ba147278f46cd8d7a8913b68a2d3f90ac3259bf5e4e4',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.2.2/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['عرض جميع الوسائط في صفحة كاملة.'],
      improved: ['تنظيم الوسائط حسب التاريخ والنوع.'],
      added: ['فتح الوسائط مباشرة من صفحة جميع الوسائط.'],
    },
  },
  {
    version: '1.2.1', versionCode: 39, releasedAt: '2026-12-26',
    published: true,
    sizeBytes: 20317890,
    sha256: '954fe48cf05bf06971cb6287608b67fe1caa6e615e2977276fc5b1be0b9eb18b',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.2.1/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['تحديث صور المحادثات والمجموعات.', 'إصلاحات للمكالمات والصور.'],
      improved: ['سرعة أكبر في القائمة والمحادثات.'],
      added: ['تسجيل بالبريد الإلكتروني واستعادة كلمة السر.'],
    },
  },
  {
    version: '1.2.0', versionCode: 38, releasedAt: '2026-12-26',
    published: true,
    sizeBytes: 20301506,
    sha256: '916fadf162c999304314821f6a0ecbbaa81266432c3d59d007717b01cb3d06bf',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.2.0/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['تحسين تقليب الصور والفيديو.'],
      improved: ['قائمة إرفاق أبسط وفتح أسرع للصور.'],
      added: ['عارض وسائط كامل.'],
    },
  },
  {
    version: '1.1.9', versionCode: 37, releasedAt: '2026-12-26',
    published: true,
    sizeBytes: 20301502,
    sha256: 'd3a3a96cd0d84434029e4aad48418fd7cc3a6328fb207fb830f9cd7e6997c68b',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.1.9/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['ظهور تنبيه التحديث تلقائيًا.'],
      improved: ['تحسين تعديل الصور والفيديو.'],
      added: ['ملصقات جديدة وإنشاء ملصقات خاصة.'],
    },
  },
  {
    version: '1.1.8', versionCode: 36, releasedAt: '2026-12-26',
    published: true,
    sizeBytes: 20252318,
    sha256: 'b86bbc96cb35fe8ee43ed76243a1297bd01a608babc588b488f03d5f0c7eab5b',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.1.8/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['تنظيم لوحة الإيموجي.'],
      improved: ['بحث أسهل في الإيموجي.'],
      added: ['اسم مخصص لجهات الاتصال.', 'محرر صور وفيديو.'],
    },
  },
  {
    version: '1.1.7', versionCode: 35, releasedAt: '2026-12-26',
    published: true,
    sizeBytes: 20235878,
    sha256: 'a1fd78650869c8500bfffc82819b67dbff87e7d925692727ed7632292d617600',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.1.7/plus-chat.apk',
    security: true, mandatory: false,
    notes: {
      fixed: ['إصلاحات عامة وتحسين الأمان.'],
      improved: ['شكل أوضح للمحادثات والمكالمات.'],
      added: ['لوحة إيموجي كاملة.'],
    },
  },
  {
    version: '1.1.6', versionCode: 34, releasedAt: '2026-12-26',
    published: true,
    sizeBytes: 20235878,
    sha256: '3e6b6c3ed39a4a2f150547cba580bf65d66eba1bd4f936998811e3a9ba62c415',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.1.6/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['تحسين علامات الرسائل وتنبيه الاتصال.'],
      improved: ['شكل أخف وأوضح للمحادثات.'],
      added: ['عرض التفاعلات وعددها.'],
    },
  },
  {
    version: '1.1.5', versionCode: 33, releasedAt: '2026-12-26',
    published: true,
    sizeBytes: 20212946,
    sha256: 'c380123ceac628396241c05531433823cad4eca59c52de0189591a3830393afe',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.1.5/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['فتح المحادثة عند أحدث رسالة.'],
      improved: ['فتح أسرع للمحادثات والصور.'],
      added: ['مزامنة اختيارية لجهات الاتصال.'],
    },
  },
  {
    version: '1.1.4', versionCode: 32, releasedAt: '2026-12-26',
    published: false, // يبقى true وقت نشر ملف الناس فعليًا (الحجم والبصمة من البناء الحالي)
    sizeBytes: 20079069,
    sha256: '854352d60936e9ef49ff041d835611b9924785d8a9aa6b42fca079a5bc6aba45',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.1.4/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['التحقق من ملف التحديث قبل التثبيت.'],
      improved: ['تنبيه تحديث أوضح.'],
      added: ['شاشة «إيه الجديد».'],
    },
  },
  {
    version: '1.1.3', versionCode: 31, releasedAt: '2026-12-26',
    published: true,
    sizeBytes: 20079069,
    sha256: 'e6db4586811445da6266543837e124bd838476943128694a753136d281febd82',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.1.3/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['تحسين الرد على الرسائل وعرض الصور.'],
      improved: ['سرعة وسلاسة أكبر.'],
      added: ['مكالمات بين شبكات مختلفة.'],
    },
  },
  {
    version: '1.1.2', versionCode: 30, releasedAt: '2026-12-26',
    published: true, sizeBytes: 20079069, sha256: '',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.1.2/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['إصلاحات لمكالمات الفيديو.'],
      improved: ['سلاسة أكبر في المحادثات.'],
      added: ['تعديل الصور والحالة النصية.'],
    },
  },
  {
    version: '1.1.0', versionCode: 28, releasedAt: '2026-12-26',
    published: true, sizeBytes: 20062761, sha256: '',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.1.0/plus-chat.apk',
    security: true, mandatory: false,
    notes: {
      fixed: ['تحسين أمان الحسابات.'],
      improved: ['سرعة أكبر في المحادثات.'],
      added: ['ملصقات وحماية إضافية للحساب.'],
    },
  },
];

const PLAY_URL = 'https://play.google.com/store/apps/details?id=com.pluschat.app';

function cleanNotes(n) {
  const out = { fixed: [], improved: [], added: [] };
  if (!n || typeof n !== 'object') return out;
  for (const k of Object.keys(out)) {
    if (Array.isArray(n[k])) {
      out[k] = n[k].map(x => String(x).trim()).filter(Boolean)
        .map(x => x.slice(0, 300)).slice(0, 12);
    }
  }
  return out;
}

function cleanRelease(r) {
  if (!r || typeof r !== 'object') return null;
  const version = String(r.version || '').replace(/^v/, '').trim();
  const versionCode = Number(r.versionCode) || 0;
  if (!/^\d+\.\d+\.\d+$/.test(version) || versionCode <= 0) return null;
  const sha256 = String(r.sha256 || '').trim().toLowerCase();
  const security = r.security === true;
  return {
    version, versionCode,
    releasedAt: String(r.releasedAt || '').slice(0, 10),
    published: r.published === true,
    sizeBytes: Math.max(0, Math.floor(Number(r.sizeBytes) || 0)),
    sha256: /^[0-9a-f]{64}$/.test(sha256) ? sha256 : '',
    apkUrl: String(r.apkUrl || ''),
    security,
    // إجباري بس لو مشكلة أمان — غير كده بيتلغي مهما اتكتب
    mandatory: security && r.mandatory === true,
    notes: cleanNotes(r.notes),
  };
}

/** فحص سلامة البيانات: بيرجع قائمة مشاكل (فاضية = سليم). */
function validate(releases) {
  const problems = [];
  const list = Array.isArray(releases) ? releases : [];
  if (!list.length) problems.push('no releases');
  let prevCode = Infinity;
  for (const raw of list) {
    const r = cleanRelease(raw);
    if (!r) { problems.push('bad release entry'); continue; }
    if (r.versionCode >= prevCode) problems.push('not newest-first: ' + r.version);
    prevCode = r.versionCode;
    if (raw && raw.mandatory === true && raw.security !== true)
      problems.push('mandatory without security: ' + r.version);
    if (r.published) {
      if (!/^https:\/\/github\.com\/pluschat-eg\/plus-chat\/releases\/download\/v[\d.]+\/plus-chat\.apk$/.test(r.apkUrl))
        problems.push('bad apkUrl: ' + r.version);
      if (/owner/i.test(r.apkUrl)) problems.push('owner apk must never publish: ' + r.version);
    }
    const total = r.notes.fixed.length + r.notes.improved.length + r.notes.added.length;
    if (!total) problems.push('empty notes: ' + r.version);
  }
  return problems;
}

function loadReleases(env) {
  const raw = env && env.UPDATE_MANIFEST_JSON;
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const list = (Array.isArray(parsed) ? parsed : parsed.releases || [])
        .map(cleanRelease).filter(Boolean)
        .sort((a, b) => b.versionCode - a.versionCode);
      if (list.length && !validate(list).length) return list;
    } catch (e) { /* بيانات غلط في البيئة: نرجع للمدمجة بدل ما نوقع السيرفر */ }
  }
  return RELEASES.map(cleanRelease).filter(Boolean);
}

/**
 * رد /api/app-update: أحدث إصدار منشور + تاريخ الإصدارات.
 * channel=play: مفيش رابط APK أصلًا، التحديث من المتجر بس.
 * channel=owner: مفيش رابط APK عام، نسخته بتوصله من بره المتجر/الصفحة.
 */
function updateInfo(releases, currentVersionCode, channel) {
  const list = (releases || []).map(cleanRelease).filter(Boolean)
    .sort((a, b) => b.versionCode - a.versionCode);
  const latest = list.find(r => r.published) || null;
  const cur = Number(currentVersionCode) || 0;
  const ch = ['public', 'owner', 'play'].includes(channel) ? channel : 'public';
  const strip = r => {
    if (!r) return null;
    const o = Object.assign({}, r);
    if (ch !== 'public') { o.apkUrl = ''; o.sha256 = ''; o.sizeBytes = 0; }
    return o;
  };
  const available = !!(latest && cur > 0 && latest.versionCode > cur);
  return {
    ok: true,
    channel: ch,
    currentVersionCode: cur,
    updateAvailable: available,
    mandatory: !!(available && latest.mandatory && latest.security),
    latest: strip(latest),
    playUrl: PLAY_URL,
    history: list.map(strip),
  };
}

module.exports = { RELEASES, PLAY_URL, cleanRelease, validate, loadReleases, updateInfo };
