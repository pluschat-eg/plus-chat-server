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
    version: '1.4.1', versionCode: 59, releasedAt: '2026-12-28',
    published: true,
    sizeBytes: 20420094,
    sha256: 'c9b2c145b30bfc9c8b5bcf9bbeb7bdb58e1e919711e7875e7ebd2100f6813e71',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.4.1/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: [
        'شاشة عرض حالتك النصية بقت زي ما طلبت: الخلفية لون صلب من غير تدرّج غامق فوق وتحت، والنص في النص بحجم بيظبط نفسه مع طوله.',
      ],
      improved: [
        'فوق الحالة: شريط التقدم، وسهم الرجوع، وصورتك وعليها علامة + خضراء لفتح إضافة حالة، و«حالتي» ووقت النشر، وقائمة الخيارات شمال.',
      ],
      added: [
        'تحت حالتك كبسولة غامقة بعدد المشاهدات تدوس عليها تشوف مين شاف، وجنبها دواير غامقة لمشاركة الحالة بره بلس شات ونسخ نصها أو حفظ صورتها.',
        'قائمة خيارات حالتك بقى فيها مشاركة وخصوصية الحالة جنب مين شاف والحذف.',
      ],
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
      fixed: [
        'تصغير مكالمة الفيديو بقى شغال: دوس «تصغير» فوق أو ارجع وانت في المكالمة، فتصغر في نافذة صغيرة وتفضل شغالة وانت بتستخدم موبايلك.',
      ],
      improved: [
        'جودة مكالمة الفيديو بقت أوضح: التصوير لحد 720p والإرسال لحد 2 ميجابت، ولو النت ضعيف الجودة بتنزل لوحدها عشان المكالمة ما تقطعش. على بيانات الموبايل هتستهلك باقة أكتر شوية.',
      ],
      added: [
        'زرار «تصغير» ظاهر فوق في مكالمة الفيديو، وموجود كمان في قائمة خيارات المكالمة. لو موبايلك رافض التصغير هتظهرلك رسالة تقولك تفعّل «صورة داخل صورة» لبلس شات من الإعدادات.',
      ],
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
      fixed: [
        'تبويب التحديثات بقى يعرض القنوات اللي متابعها وقنواتك بس، بدل ما كل القنوات تبقى معروضة تحت الحالة.',
        'لو فتحت محادثة أو قناة من إشعار ورجعت، هتروح للشاشة الرئيسية بدل ما التطبيق يقفل.',
      ],
      improved: [
        'القنوات اللي مش متابعها بقت في «استكشاف القنوات» لوحدها، مرتبة وواضحة من غير زحمة في تبويب التحديثات.',
      ],
      added: [
        'بحث فوري في «استكشاف القنوات» بالاسم أو الوصف، والدوس على أي قناة يفتحها عشان تشوفها وتتابعها.',
        'المكالمة بقت تظهر جوه المحادثة بفقاعة فيها أيقونة ونوعها ومدتها، والفائتة بالأحمر، والدوس عليها يتصل تاني.',
      ],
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
      fixed: [
        'الريكورد ما بقاش مجرد كلمة «رسالة صوتية»: بقى بصورة صاحبه وموجة صوت ومدة واضحة زي ما طلبت.',
        'الدوس على الريكورد وهو شغال بيوقفه مؤقتًا ودوسة تانية تكمله، بدل ما يعيد من الأول.',
        'المكالمة الواردة صوت أو فيديو بقت تفتح شاشة الرنين على طول والتطبيق مفتوح، ولو إشعارها اتأخر التطبيق بيدور عليها كل شوية وهي لسه بترن.',
        'الشريط اللي تحت (المحادثات والتحديثات والمجتمعات والمكالمات) ما بقاش يختفي بعد فتح حالة من الشات.',
      ],
      improved: [
        'موجة الريكورد بتتلون مع تقدم التشغيل، وتقدر تدوس عليها أو تسحب عشان تقدم وترجع في الصوت.',
        'أثناء التسجيل هتشوف موجة صوتك حية وعدّاد، وتقدر توقف التسجيل مؤقتًا وتكمله أو تحذفه.',
      ],
      added: [
        'سرعة تشغيل الريكورد 1× و1.5× و2× من الدايرة اللي فوق صورة صاحبه وقت التشغيل.',
      ],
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
      fixed: [
        'اقتباس الرد على الحالة بقى واضح الألوان، واسم صاحب الحالة ونوعها باينين بدل الكلام الباهت.',
        'الدوس على اقتباس الحالة في الشات بقى يفتح الحالة نفسها على طول لو لسه موجودة.',
        'جرس المكالمة الصادرة بقى شغال: هتسمع رنين وانت بتتصل صوت أو فيديو لحد ما الطرف التاني يرد.',
        'أزرار الكاميرا ما بقتش مكررة: الإغلاق والفلاش فوق، وتبديل الكاميرا تحت جنب الالتقاط بس.',
        'شاشة الحالة النصية بقت واضحة: «اكتب حالة» في النص، وتقدر تكتب وتنشر على طول بدل الأيقونات المبعثرة.',
      ],
      improved: [
        'صورة الحالة المصغّرة بقت ظاهرة جوه اقتباس الرد عليها زي الصور، والقلب أو الشرح باين جنبها.',
        'فتح الحالة بقى بحركة ناعمة: تكبير خفيف وطلوع هادي بدل الظهور المفاجئ.',
        'ألوان كل الاقتباسات في الشات بقت متناسقة مع لون الفقاعة والثيم، فالكلام أوضح في الليلي والنهاري.',
        'كلام الشات بقى أنضف وأوضح: سطور مريحة، محاذاة صح للعربي والإنجليزي، والوقت والصحين في آخر سطر من الرسالة.',
        'شاشة الكاميرا بقت مرتبة: شريط آخر الصور، معرض وتأثيرات والتقاط وتبديل في صف واحد، وصورة/فيديو تحت الالتقاط.',
        'الحالة النصية بقت بنفس الترتيب السهل: الإغلاق والألوان والخط فوق في دواير، وتحت صوتية ونص وصورة وفيديو، وكل وضع بيفتح شاشته فعلًا.',
      ],
      added: [
        'صورة الحالة المصغّرة بقت جزء من اقتباس الرد، والدوس عليها يفتح الحالة نفسها.',
        'تأثيرات للصورة من الكاميرا: طبيعي ودافئ وبارد وحيوي وأبيض وأسود، وبتتطبق على الصورة قبل الإرسال.',
      ],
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
      fixed: [
        'المكالمة الواردة بقت بواجهة مكالمة النظام الحديثة، وإشعارها بيختفي لو وصل متأخر بعد انتهاء الرنين.',
        'من الإعدادات ← الإشعارات تقدر تشوف حالة إذن الإشعارات والمكالمة بملء الشاشة والبطارية، وتظبطها من روابط مباشرة.',
      ],
      improved: [
        'شاشة مكالمة الفيديو بقت ملء الشاشة بتدرّج فوق وتحت، وصورتك المصغّرة بحواف مدوّرة فوق شريط التحكم، ودوسة عليها بتبدّل الكبير والصغير.',
        'الأزرار ما بقتش تتغطى بالنوتش أو أزرار تنقّل الموبايل في المكالمة والكاميرا والشريط السفلي.',
        'الكاميرا بقت تستهدف ٣٠ فريم ثابت في المكالمة والمعاينة، مع تثبيت وتركيز وإضاءة تلقائية لو الجهاز يدعمها.',
        'تبديل الكاميرا الأمامية والخلفية بقى من غير شاشة سوداء: آخر إطار يفضل ظاهر لحد أول إطار جديد.',
      ],
      added: [
        'زرار إضاءة الشاشة على الشمال في مكالمة الفيديو عشان وشك يبان في الضلمة.',
      ],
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
      fixed: [
        'حساب الدعم بقى مكتوب تحت اسمه «حساب فريق الدعم الرسمي» بدل آخر ظهور، وصورته علامة بلس الخضراء.',
        'التفاعل مع الحالة والرد عليها بقوا شغالين من شاشة الحالة نفسها.',
      ],
      improved: [
        'شاشة الحالة بقت بملء الشاشة: الصورة أو الفيديو ورا الاسم والأزرار، وكبسولة رد وقلب وتفاعل وإعادة نشر تحت.',
        'شاشة المكالمة بقت بأزرار أيقونات واضحة في كبسولة غامقة تحت: إنهاء وكتم وفيديو ومكبر صوت وخيارات، وتبديل الكاميرا على الشمال فوق.',
        'صورتك في مكالمة الفيديو بقت فوق شريط التحكم على الشمال، مش فوق اسم اللي بتكلمه.',
      ],
      added: [
        'اسحب لفوق في الكاميرا وهي تفتحلك كل صورك، ومن الشات تقدر تختار من «المستخدمة حديثًا» على طول.',
        'إرسال الموقع بقى بيجيب موقعك الحالي فعليًا، ولو الـGPS مقفول هيقولك تشغّله من الإعدادات.',
      ],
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
      fixed: [
        'مسافة الأيقونات في صفحة معلومات جهة الاتصال بقت مظبوطة ناحية الكلام.',
      ],
      improved: [
        'أيقونات أوضح وأسهل في الشوف في الشات والقوائم وشاشة المساعدة.',
      ],
      added: [
        'لو نسيت كلمة السر، فريق الدعم يقدر يعملك كلمة سر مؤقتة بعد ما يتأكد إنك صاحب الرقم.',
      ],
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
      fixed: [
        'اسم حساب الدعم بقى يظهر «فريق الدعم في بلس شات» على طول في القائمة والمحادثة ومعلومات جهة الاتصال، حتى لو الاسم القديم كان محفوظ على موبايلك.',
        'أزرار مكالمات الصوت والفيديو اختفت تمامًا من محادثة حساب الدعم لأنه للرسايل بس.',
      ],
      improved: [
        'زراري «مراسلة» و«بحث» في صفحة معلومات حساب الدعم بقوا كبسولات عريضة وواضحة وسهلة في الدوس.',
      ],
      added: [
        'تقدر توصل لفريق الدعم بسرعة من زرار «مراسلة» وتدور في المحادثة من زرار «بحث».',
      ],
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
      fixed: [
        'صفحة معلومات حساب الدعم بقت مختصرة وواضحة: الأمان والإشعارات ومسح محتوى الدردشة بس، من غير حظر أو اسم مخصص أو خلفية.',
      ],
      improved: [
        'الحساب الرسمي بقى اسمه «فريق الدعم في بلس شات» بالعلامة الزرقاء عشان تعرفه على طول.',
      ],
      added: [
        'شاشة جديدة «المساعدة والملاحظات» من الإعدادات: مركز المساعدة وإرسال ملاحظات والشروط وسياسة الخصوصية ومعلومات التطبيق.',
        'معلومات التطبيق فيها الاسم والإصدار واللوجو وزر التراخيص والمطوّر.',
      ],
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
      fixed: [
        'منع الأسماء الشبيهة بالحساب الرسمي عشان محدش ينتحل اسمه.',
        'أزرار المكالمات اختفت من محادثة الحساب الرسمي لأنه للرسايل بس.',
        'قص الصورة بقى يعرضها كاملة بـ8 نقط وتقدر تعوّج الخطوط، وقصك يفضل متحدد طول ما شاشة التعديل مفتوحة.',
        '«متصل الآن» بقت أدق: المزامنة في الخلفية مش هتظهرك متصل، وفرق ساعة الموبايل بيتحسب.',
        'علامات الصح بقت لكل رسالة لوحدها، وفي الجروب الصحين والأزرق بعد ما كل الأعضاء يستلموا أو يقروا.',
      ],
      improved: [
        'الحساب الرسمي بقى واضح ومعروف على طول في قائمة الشات وجوه المحادثة.',
      ],
      added: [
        'علامة توثيق زرقاء جنب «بلس شات الرسمي» عشان تعرفه على طول، ومش بتظهر عند أي حد تاني.',
        'تقدر تكلّم الحساب الرسمي من «اتصل بنا» ويوصلك الرد في نفس المحادثة.',
      ],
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
      fixed: [
        'شاشة تعديل الصورة بقت كاملة: حفظ ومرة واحدة بقوا موجودين فيها على طول.',
      ],
      improved: [
        'اختيار «مرة واحدة» بقى جنب خانة التعليق وبينوّر أخضر لما تفعّله، ولكل صورة حالتها لو بتعدل أكتر من صورة.',
      ],
      added: [
        '٣٦ ملصقًا مصريًا جديدًا مرسومًا خصيصًا لبلس شات: ترحيب وحب وضحك وردود مصرية وأدعية.',
        'تبويب ملصقات جديد «مناسبات»: ألف مبروك ورمضان كريم وعيد سعيد وكل سنة وإنت طيب.',
        'زرار حفظ في شاشة التعديل بيحفظ الصورة بعد تعديلاتها في معرض موبايلك.',
      ],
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
      fixed: [
        'شاشة تعديل الصورة بقت مرتبة وواضحة من غير زراير مكررة ولا زحمة.',
      ],
      improved: [
        'أدوات التعديل بقت فوق في صف واحد: إغلاق وقص وتدوير وملصق ونص ورسم، وتحت خانة التعليق والإرسال بس.',
        'وأنت بتقص أو بترسم، باقي الأدوات بتختفي ويفضل قدامك الصورة وأدوات الخطوة اللي شغال فيها بس.',
      ],
      added: [
        'لو بتعدل أكتر من صورة، المصغرات وزرار الحذف بيظهروا تحت عشان تنقل بينهم بسهولة.',
      ],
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
      fixed: [
        'الملصق بقى يوصل صورة زي ما هو، مش اسمه مكتوب كلام ضخم في الشات.',
        'علامات الرسائل بقت زي واتساب: صح واحدة لما تتبعت، وصحين لما توصل، ويقلبوا أزرق أول ما الطرف التاني يشوف الرسالة.',
      ],
      improved: [
        'الصحين والأزرق بيوصلوا المرسل على طول من غير ما يستنى تحديث الشات.',
      ],
      added: [
        'ملصقات الصور القديمة اللي ظهرت كلام هتتعرض صورة وتتحمل لوحدها.',
      ],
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
      fixed: [
        '«عرض في الدردشة» من الوسائط بقى بيوديك للرسالة نفسها في الشات ويعلّم عليها، بدل ما يرجعك لصفحة الوسائط.',
      ],
      improved: [
        'صفحة «الأجهزة المرتبطة» بقت كاملة وواضحة: أجهزتك الحقيقية وآخر نشاطها، وتقدر تفصل أي جهاز في أي وقت.',
      ],
      added: [
        'ربط جهاز جديد بمسح رمز QR: من الجهاز الجديد دوس «ربط هذا الجهاز بحساب موجود»، وامسح الرمز من الإعدادات ← الأجهزة المرتبطة ← ربط جهاز، فيتفتح حسابك هناك من غير كتابة كلمة السر.',
      ],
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
      fixed: [
        'حركة الصور في العارض بقت أنعم وأسهل، والتقليب بيتبع صباعك من غير تقطيع.',
      ],
      improved: [
        'شريط الصورة العلوي والسفلي بقوا أوضح: الاسم والوقت والتنزيل وإعادة التوجيه والرد والتفاعل.',
      ],
      added: [
        'قائمة ⋮ كاملة للصورة والفيديو: تعديل ومشاركة ونجمة وعرض في الدردشة وإنشاء ملصق وحذف، وقائمة «المزيد» فيها جميع الوسائط والعرض في المعرض والتدوير واستخدام الصورة كخلفية أو صورة ملف شخصي.',
      ],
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
      fixed: [
        'تحديد الدردشات بالدوسة المطولة بقى بعلامة خضرا وشريط علوي وقائمة ⋮ بنفس الترتيب السهل.',
      ],
      improved: [
        'إشعارات الدردشة المقفولة بقت عامة، من غير اسم ولا محتوى الرسالة.',
      ],
      added: [
        'قفل الدردشة وإخفاؤها: الدردشة المقفولة بتختفي من القائمة والبحث وبتعيش في مجلد «الدردشات المقفولة» بيفتح بالبصمة أو رمز قفل الجهاز.',
      ],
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
      fixed: [
        '«جميع الوسائط» بقت صفحة كاملة بدل النافذة الصغيرة.',
      ],
      improved: [
        'الوسائط مترتبة بالتاريخ: اليوم وأمس والأسبوع الماضي والشهر الماضي.',
        'شبكة صور من الطرف للطرف زي ما طلبت، وشرائح تصفية: الصور ومقاطع الفيديو ومستندات وروابط والصوتيات.',
      ],
      added: [
        'دوسة على أي صورة أو فيديو في «جميع الوسائط» بتفتح عارض التقليب على طول.',
      ],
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
      fixed: [
        'صور الأشخاص والمجموعات في القائمة الرئيسية بقت تتحدث على طول لما تتغير.',
        'إصلاح قفل المكالمات، وشكل الصور في الشات بقى بنسبة أبعادها الحقيقية وحواف مدورة.',
      ],
      improved: [
        'القائمة الرئيسية أسرع: صور جهات الاتصال بتتجهز قبل ما توصل لها وانت بتمرر.',
        'التمرير في الشات المليان صور بقى أنعم: اللي جاي بيتجهز قبل ظهوره.',
      ],
      added: [
        'تسجيل بإيميل إجباري و«نسيت كلمة السر» بكود يوصل على الإيميل.',
      ],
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
      fixed: [
        'تقليب الصور والفيديو جوه الشات بقى بيتبع صباعك، والصورة اللي بعدها بتتجهز قبل ما تسحب لها.',
      ],
      improved: [
        'قائمة الإرفاق بقت سهلة وبسيطة: ٨ اختيارات أساسية والباقي تحت «المزيد».',
        'الصور بتفتح أسرع: المعاينة بتظهر على طول والصورة الكاملة بتحل محلها من غير شاشة تحميل.',
        'تنبيه التحديث بقى كارت ناعم ورايق بزرين «دلوقتي» و«نفكرك بعدين».',
      ],
      added: [
        'حركة «نَفَس بلس» الأصلية: ضغطات ودخول شاشات وتبويبات أنعم، وخلفية محادثة جديدة بنفس الهوية.',
        'عارض وسائط كامل: سحب لأعلى للتفاصيل، ومشاركة وحفظ وحذف وتوجيه للصور والفيديو.',
      ],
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
      fixed: [
        'تنبيه التحديث بقى يظهر لوحده أول ما تفتح البرنامج أو ترجع له، من غير ما تدخل الإعدادات.',
      ],
      improved: ['النصوص والملصقات في تعديل الصور والفيديو بقت تتحرك وتكبر وتصغر وتدوّر باللمس.'],
      added: [
        'ملصقات بلس الذهبية: مكتبة ملصقات ثابتة ومتحركة بمفضلة وتصنيفات.',
        'تقدر تعمل ملصقك الخاص من صورة أو فيديو، وتستخدمه في الشات والتعديل والحالات.',
        'كل مرحلة تعديل ليها زرار «✓ تم» وتراجع وإعادة، من غير ما تضيع تعديلاتك.',
      ],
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
      fixed: [
        'لوحة الإيموجي بقت تحت شريط الكتابة زي واتساب بالضبط، مش فوقه.',
        'زرار الحذف في اللوحة بقى ظاهر كامل، والضغطة المطولة عليه بتحذف على طول.',
      ],
      improved: ['شريط فئات الإيموجي بقى تحت خالص بنفس ترتيب واتساب، والمختارة باينة.'],
      added: [
        'بحث إيموجي بالعربي من اللوحة، وكبسولة إيموجي/ملصقات فوق.',
        '«المستخدمة مؤخرًا» في أول اللوحة، وفئة أعلام لوحدها فيها علم مصر.',
        'مميزات بلس الذهبية: اسم مخصص لأي شخص يظهر عندك بس، من مميزات بلس أو معلومات جهة الاتصال، وتقدر ترجع للاسم الأصلي.',
        'كل تحديث بييجي كإشعار: تحدّث دلوقتي ولا نفكرك بعدين؟ ولو أجلته هنفكرك بعد ١٢ ساعة لحد ما تحدّث.',
        'محرر صور وفيديو جديد: كل الأدوات تحت خالص، مقص ✂️ ظاهر على طول، × وجنبها تراجع، ألوان رسم كتير، شخبطة بكسلة، ملصقات، وتكبير بالأصبعين.',
        'تعديل الفيديو قبل الإرسال: قص، رسم وبكسلة ونص وملصقات بتتحرق على الفيديو نفسه.',
      ],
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
      fixed: [
        'الشات بيفتح على آخر رسالة من تحت، والاسم الطويل ما بقاش يتقص.',
        'أزرار مكالمة الفيديو بقت ظاهرة كاملة، وشريط الرد بقى أوضح.',
        'شلنا كل الاهتزازات من البرنامج.',
        'قوّينا أمان الاتصال بالسيرفر وقفلنا الاتصالات غير المشفرة.',
      ],
      improved: ['أيقونات الكاميرا والمشبك في شريط الكتابة بقت مظبوطة جنب بعض.'],
      added: [
        'لوحة إيموجي كاملة: بحث، والمستخدمة مؤخرًا، وفئات تحت.',
        '«إيه الجديد» بقى بسيط: إصلاحات وإضافات بس.',
      ],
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
      fixed: ['علامات وصول الرسالة بقت أوضح جنب الوقت.', 'شريط «غير متصل» ما بقاش يفضل ظاهر والنت شغال.'],
      improved: [
        'الأيقونات بقت أنضف وأوضح على أي شاشة، وبزيادة بسيطة جدًا في الحجم.',
        'فقاعات الرسائل والتفاعلات بقت أخف وأسهل في العين.',
        'لوحة الإيموجي بقت أخف لما تبدل بين أقسامها أو تبحث فيها.',
      ],
      added: ['تفاعلك الحالي على الرسالة بيبان مميز، والتفاعلات المتكررة بتتجمع بعددها.'],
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
      fixed: ['الشات القديم بقى يفتح على آخر رسالة، ولو فيه جديد ما اتقراش يفتح عنده.'],
      improved: [
        'الشات بيفتح على طول من الرسائل المحفوظة على موبايلك، والمزامنة بتحصل في الخلفية.',
        'الصور بقت تظهر بمصغرة خفيفة الأول، والميديا الكاملة بتتحمل مرة واحدة بس.',
      ],
      added: ['زرار النزول لآخر الشات بقى عليه عدد الرسائل الجديدة.', 'مزامنة جهات اتصال اختيارية بموافقتك، عشان الحالة تظهر للمحفوظين عند بعض.'],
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
      fixed: ['التحديث بقى يتأكد من الملف قبل ما يثبّته، عشان ما ينزّلش ملف غلط أو ناقص.'],
      improved: ['تنبيه التحديث بقى أوضح: رقم الإصدار وحجمه وإيه اللي اتغير، قبل ما تدوس تحديث.'],
      added: [
        'شاشة «إيه الجديد» بتظهر مرة واحدة بعد التحديث، وموجودة في الإعدادات مع الإصدارات القديمة.',
        'زرار «بعدين» بيأجل التنبيه، والتحديث الإجباري بس لو فيه مشكلة أمان.',
      ],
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
      fixed: [
        'الرد على الرسالة بقى بسحب خفيف من الرسالة نفسها.',
        'الصور والحالة بيفتحوا شاشة كاملة، مش في صندوق صغير.',
        'إصلاحات لمكالمة الفيديو عشان ما تخرجش فجأة.',
      ],
      improved: ['البرنامج بقى أخف وأسرع في الشات والتنقل.'],
      added: ['المكالمات بقت تقدر تشتغل بين شبكات مختلفة.'],
    },
  },
  {
    version: '1.1.2', versionCode: 30, releasedAt: '2026-12-26',
    published: true, sizeBytes: 20079069, sha256: '',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.1.2/plus-chat.apk',
    security: false, mandatory: false,
    notes: {
      fixed: ['إصلاحات في مكالمة الفيديو والخروج منها.'],
      improved: ['سلاسة أكتر في الشات والكتابة والتنقل.'],
      added: [
        'إعادة التوجيه بقت جوه بلس شات بس، والمشاركة بره البرنامج لوحدها.',
        'تعديل الصور قبل ما تبعتها، والحالة النصية شاشة كاملة.',
      ],
    },
  },
  {
    version: '1.1.0', versionCode: 28, releasedAt: '2026-12-26',
    published: true, sizeBytes: 20062761, sha256: '',
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v1.1.0/plus-chat.apk',
    security: true, mandatory: false,
    notes: {
      fixed: ['قفلنا ثغرات كانت ممكن تسمح لحد يدخل حساب غيره.'],
      improved: ['الشات بيفتح على طول والرسائل بتوصل أسرع.'],
      added: ['استيكرات، وإيموجي أكتر، ورقم سري إضافي لحماية الحساب.'],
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
