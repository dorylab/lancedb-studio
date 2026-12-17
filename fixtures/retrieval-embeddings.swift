// Rebuild the bundled vectors on macOS with the English sentence model installed.
// swift fixtures/retrieval-embeddings.swift > fixtures/retrieval-embeddings.json
import Foundation
import NaturalLanguage

let model: NLEmbedding = {
    guard let value = NLEmbedding.sentenceEmbedding(for: .english, revision: 1),
          value.dimension == 512 else {
        fatalError("English sentence model revision 1 unavailable")
    }
    return value
}()

struct Sample: Encodable {
    let title: String
    let topic: String
    let body: String
    let vector: [Float]

    init(_ title: String, _ topic: String, _ body: String) {
        self.title = title
        self.topic = topic
        self.body = body
        self.vector = embedding(body)
    }
}

struct Corpus: Encodable {
    let model: String
    let documents: [Sample]
    let queries: [String: [Float]]
}

func embedding(_ text: String) -> [Float] {
    guard let values = model.vector(for: text), values.count == model.dimension else {
        fatalError("No embedding for a sample sentence")
    }
    return values.map { Float($0) }
}

let documents = [
    Sample("Repairing a puncture", "cycling", "Remove the bicycle wheel, patch the punctured inner tube and inflate the tire."),
    Sample("Stopping safely", "cycling", "Tighten loose brake cables and inspect the pads before riding downhill."),
    Sample("Checking the chain", "cycling", "Apply a drop of lubricant to each bicycle chain link and wipe away the excess."),
    Sample("Spare parts", "cycling", "Pack a tire lever, a pump and a spare tube for a long bike ride."),
    Sample("Baking a loaf", "cooking", "Bake the bread in a hot oven until the crust is golden and crisp."),
    Sample("Sourdough starter", "cooking", "Feed the sourdough starter with flour and water before mixing the dough."),
    Sample("Summer fruit", "cooking", "Blend ripe peaches with crushed ice and a squeeze of lemon juice."),
    Sample("Evening meal", "cooking", "Simmer the lentils and carrots in a covered pot until tender."),
    Sample("Night sky", "photography", "Photograph stars at night with a tripod and a long exposure."),
    Sample("Wildlife portraits", "photography", "Use a telephoto lens to capture birds without disturbing their nests."),
    Sample("Alpine railway", "travel", "A scenic train climbs through pine forests to the mountain station."),
    Sample("Station platform", "travel", "Check the railway timetable before boarding the overnight train."),
    Sample("Coastal walk", "travel", "The footpath follows the cliffs to a lighthouse above the sea."),
    Sample("Sketching shapes", "art", "A red triangle stands out against a dark blue background."),
    Sample("Paper collage", "art", "The children cut green squares and yellow circles out of colored paper."),
    Sample("Brush care", "art", "Rinse watercolor brushes in clean water after painting.")
]

let questions = [
    "Red triangle",
    "How do I fix a flat bicycle tire?",
    "Fresh bread from the oven",
    "Photographing stars at night",
    "Train to the mountains"
]
let corpus = Corpus(
    model: "apple-sentence-en-v1",
    documents: documents,
    queries: Dictionary(uniqueKeysWithValues: questions.map { ($0, embedding($0)) })
)
let encoder = JSONEncoder()
encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
FileHandle.standardOutput.write(try encoder.encode(corpus))
print("")
